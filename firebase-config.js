// ═══════════════════════════════════════════════
// FIREBASE CONFIG
// ═══════════════════════════════════════════════
const firebaseConfig = {
  apiKey: "AIzaSyCuo4N-w-5JFu2pLwmNmPrnuB56q0-9Ikc",
  authDomain: "pedagogical-tools.firebaseapp.com",
  databaseURL: "https://pedagogical-tools-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "pedagogical-tools",
  storageBucket: "pedagogical-tools.firebasestorage.app",
  messagingSenderId: "439078826304",
  appId: "1:439078826304:web:66b01e7e2c19ac9c7a4aa5"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const db = firebase.database();

// ═══════════════════════════════════════════════
// STUDENT NAMES — saved on the server only as an "enc1-..." code
// (student-name-crypto.js). The code is also the key under groups/.
// Groups saved before this change keep their plain-name key and still work.
// ═══════════════════════════════════════════════
const groupKeys = {}; // name typed by the students -> key under groups/

async function groupRef(groupName) {
  if (groupKeys[groupName]) return db.ref('groups/' + groupKeys[groupName]);
  const enc = await NameCrypto.encrypt(groupName);
  if ((await db.ref('groups/' + enc).once('value')).exists()) {
    groupKeys[groupName] = enc;
  } else {
    // old group saved under its plain name?
    let old = false;
    try { old = (await db.ref('groups/' + groupName).once('value')).exists(); } catch (e) {}
    groupKeys[groupName] = old ? groupName : enc;
  }
  return db.ref('groups/' + groupKeys[groupName]);
}

async function encryptGroup(data) {
  const out = await NameCrypto.encryptFields(data, ['name']);
  if (Array.isArray(data.players)) {
    out.players = await Promise.all(data.players.map(p => NameCrypto.encryptFields(p, ['name'])));
  }
  return out;
}

async function decryptGroup(data) {
  if (!data) return data;
  const out = await NameCrypto.decryptFields(data, ['name', 'key']);
  if (Array.isArray(data.players)) {
    out.players = await NameCrypto.decryptList(data.players, ['name']);
  }
  return out;
}

// ═══════════════════════════════════════════════
// DB HELPERS
// ═══════════════════════════════════════════════
const DB = {
  // --- Concepts / Questions ---
  async loadConcepts() {
    const snap = await db.ref('concepts').once('value');
    return snap.val();
  },

  async saveConcepts(concepts) {
    await db.ref('concepts').set(concepts);
  },

  async saveConceptQuiz(conceptId, quiz) {
    await db.ref(`concepts/${conceptId}/quiz`).set(quiz);
  },

  async initConceptsIfEmpty(defaultConcepts) {
    const snap = await db.ref('concepts').once('value');
    if (!snap.exists()) {
      const mapped = {};
      defaultConcepts.forEach((c, i) => { mapped[c.id] = c; });
      await db.ref('concepts').set(mapped);
      return defaultConcepts;
    }
    // Return as array
    const val = snap.val();
    return Object.values(val);
  },

  // --- Groups / Players ---
  async registerGroup(groupName, mode) {
    const ref = await groupRef(groupName);
    const snap = await ref.once('value');
    if (snap.exists()) {
      // Update lastSeen
      await ref.update({ lastSeen: Date.now() });
      return decryptGroup(snap.val());
    }
    const data = {
      name: groupName,
      mode: mode, // 'solo' or 'group'
      score: 0,
      pos: 0,
      visited: [],
      conceptScores: {},
      createdAt: Date.now(),
      lastSeen: Date.now()
    };
    await ref.set(await encryptGroup(data));
    return data;
  },

  async createGroup(groupName, data) {
    await (await groupRef(groupName)).set(await encryptGroup(data));
  },

  async updateGroupProgress(groupName, updates) {
    await (await groupRef(groupName)).update({
      ...(await encryptGroup(updates)),
      lastSeen: Date.now()
    });
  },

  async getGroupData(groupName) {
    const snap = await (await groupRef(groupName)).once('value');
    return decryptGroup(snap.val());
  },

  // --- Leaderboard ---
  async getLeaderboard(limit = 20) {
    const snap = await db.ref('groups')
      .orderByChild('score')
      .limitToLast(limit)
      .once('value');
    const groups = [];
    snap.forEach(child => {
      groups.push(child.val());
    });
    return Promise.all(groups.reverse().map(decryptGroup)); // highest first
  },

  onLeaderboardChange(callback, limit = 20) {
    db.ref('groups')
      .orderByChild('score')
      .limitToLast(limit)
      .on('value', snap => {
        const groups = [];
        snap.forEach(child => {
          groups.push(child.val());
        });
        Promise.all(groups.reverse().map(decryptGroup)).then(callback);
      });
  },

  // --- Admin ---
  async verifyAdmin(password) {
    const snap = await db.ref('admin/password').once('value');
    if (!snap.exists()) {
      // First time — set default password
      await db.ref('admin/password').set('ibt1234');
      return password === 'ibt1234';
    }
    return snap.val() === password;
  },

  async changeAdminPassword(newPassword) {
    await db.ref('admin/password').set(newPassword);
  }
};

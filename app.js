import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// CONFIGURACIÓN REAL DE FIREBASE
const firebaseConfig = {
  apiKey: "AIzaSyAU8Ic9gpVftlYew4QlXMU9abQ9xWX9ktU",
  authDomain: "juego-pareja-fa493.firebaseapp.com",
  projectId: "juego-pareja-fa493",
  storageBucket: "juego-pareja-fa493.firebasestorage.app",
  messagingSenderId: "132246592643",
  appId: "1:132246592643:web:4f6ab1519eaa9a2dde0fb6",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// Carga dinámica desde preguntas.json
let CONTENT = { match: [], trivia: [], quien: [] };
async function loadQuestions() {
  try {
    const res = await fetch("preguntas.json");
    if (!res.ok) throw new Error("No se pudo cargar preguntas.json");
    CONTENT = await res.json();
  } catch (err) {
    console.error("Error cargando preguntas.json:", err);
    CONTENT = {
      match: ["Ver una película en casa con pizza y manta"],
      trivia: ["¿Qué es lo que más te gusta hacer conmigo?"],
      quien: ["¿Quién tarda más en arreglarse para salir?"]
    };
  }
}
await loadQuestions();

const MODE_LABELS = {
  match: "Match de Planes",
  trivia: "Trivia",
  quien: "¿Quién es más probable?",
  triki: "Triki",
  ahorcado: "Muñeco quemado",
  bomba: "Hablar para ganar",
  memoria: "Memoria 4x4"
};

const WIN_COMBOS = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

const ALPHABET = "ABCDEFGHIJKLMNÑOPQRSTUVWXYZ".split("");
const MAX_WRONG = 6;

const BOMBA_DIFFICULTIES = {
  easy: { duration: 90, maxStrikes: 3, label: "Fácil" },
  normal: { duration: 60, maxStrikes: 2, label: "Normal" },
  hard: { duration: 45, maxStrikes: 1, label: "Difícil" }
};

const BOMBA_COLORS = ["rojo", "azul", "verde", "amarillo"];
const BOMBA_COLOR_LABELS = {
  rojo: "ROJO",
  azul: "AZUL",
  verde: "VERDE",
  amarillo: "AMARILLO"
};
const BOMBA_SYM_LIST = ["★", "♥", "◆", "●"];
const MEMORIA_EMOJIS = ["❤️", "🍕", "🌙", "🎵", "✈️", "🎮", "🍫", "🔥"];

function generateRandomCodeMap() {
  const used = new Set();
  return BOMBA_SYM_LIST.map((sym) => {
    let code = "";
    while (!code || used.has(code)) {
      code = String(100 + Math.floor(Math.random() * 900));
    }
    used.add(code);
    return { sym, code };
  });
}

function playBeep(freq = 880, durationMs = 70) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close();
    }, durationMs);
  } catch {
    // Si el navegador bloquea el audio sin interacción previa, se ignora
  }
}

function createInitialMemoria(turnPlayer = "") {
  const deck = [...MEMORIA_EMOJIS, ...MEMORIA_EMOJIS]
    .sort(() => Math.random() - 0.5);
  return {
    deck,
    matched: [],   // índices ya encontrados
    flipped: [],   // 0, 1 o 2 índices volteados ahora mismo
    turnPlayer,
    pairs: {},     // { nombreJugador: cantidad }
    winner: "",
    busy: false
  };
}

function createInitialTriki(playerX = "", playerO = "") {
  return {
    board: ["", "", "", "", "", "", "", "", ""],
    playerX,
    playerO,
    turn: "X",
    winner: ""
  };
}

function createInitialAhorcado(setterName = "") {
  return {
    setterName,
    word: "",
    hint: "",
    guessed: [],
    wrong: 0,
    status: "setup" // setup | playing | won | lost
  };
}

function createInitialBomba(defuserName = "", expertName = "", difficulty = "normal") {
  const diff = BOMBA_DIFFICULTIES[difficulty] || BOMBA_DIFFICULTIES.normal;

  // Módulo 1: Cables (4 cables aleatorios)
  const wires = [];
  for (let i = 0; i < 4; i++) {
    wires.push(BOMBA_COLORS[Math.floor(Math.random() * BOMBA_COLORS.length)]);
  }
  const redCount = wires.filter((w) => w === "rojo").length;
  let correctWireIdx = 0;
  if (redCount >= 2) {
    correctWireIdx = wires.lastIndexOf("rojo");
  } else if (wires[3] === "amarillo") {
    correctWireIdx = 0;
  } else if (wires.includes("azul")) {
    correctWireIdx = wires.indexOf("azul");
  } else {
    correctWireIdx = 1;
  }

  // Módulo 2: Botón (color aleatorio)
  const btnColor = BOMBA_COLORS[Math.floor(Math.random() * BOMBA_COLORS.length)];
  const btnNeedsEven = btnColor === "azul" || btnColor === "verde";

  // Módulo 3: Códigos aleatorios por símbolo (imposible memorizarlos)
  const symbolMap = generateRandomCodeMap();
  const targetObj = symbolMap[Math.floor(Math.random() * symbolMap.length)];

  // Módulo 4: Secuencia de colores (Simón dice) con mapa aleatorio único por ronda
  const shuffledTargets = [...BOMBA_COLORS].sort(() => Math.random() - 0.5);
  const seqMap = {};
  BOMBA_COLORS.forEach((col, i) => {
    seqMap[col] = shuffledTargets[i];
  });
  const seqShow = [];
  for (let i = 0; i < 3; i++) {
    seqShow.push(BOMBA_COLORS[Math.floor(Math.random() * BOMBA_COLORS.length)]);
  }
  const seqAnswer = seqShow.map((col) => seqMap[col]);

  return {
    defuserName,
    expertName,
    difficulty,
    maxStrikes: diff.maxStrikes,
    durationSec: diff.duration,
    status: "setup", // setup | playing | won | lost
    step: 0, // 0 = cables, 1 = botón, 2 = código, 3 = secuencia
    strikes: 0,
    endAt: 0,
    wires,
    correctWireIdx,
    btnColor,
    btnNeedsEven,
    symbolMap,
    symbol: targetObj.sym,
    correctCode: targetObj.code,
    seqMap,
    seqShow,
    seqAnswer,
    seqProgress: 0
  };
}

function checkTrikiWinner(board) {
  for (const [a, b, c] of WIN_COMBOS) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }
  if (board.every((cell) => cell !== "")) return "EMPATE";
  return "";
}

function normalizeWord(str) {
  return str
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-ZÑ ]/g, "")
    .trim();
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

// Estado local
let currentRoom = "";
let currentPlayer = "";
let currentMode = "match";
let currentRound = 1;
let currentIndex = 0;
let myAnswers = [];
let playerNames = [];
let customTriviaList = [];
let lastCelebratedKey = "";
let bombaTimerInterval = null;
let lastBombaState = null;
let lastBeepedSecond = -1;
let unsubscribe = null;

// Referencias DOM
const viewLobby = document.getElementById("view-lobby");
const viewGame = document.getElementById("view-game");
const viewResults = document.getElementById("view-results");

const playerNameInput = document.getElementById("player-name");
const roomCodeInput = document.getElementById("room-code");
const gameModeSelect = document.getElementById("game-mode");
const nextGameModeSelect = document.getElementById("next-game-mode");
const lobbyError = document.getElementById("lobby-error");
const availableRoomsList = document.getElementById("available-rooms-list");

const displayRoom = document.getElementById("display-room");
const displayModeBadge = document.getElementById("display-mode-badge");
const displayProgress = document.getElementById("display-progress");
const promptText = document.getElementById("prompt-text");
const btnShareRoom = document.getElementById("btn-share-room");
const scoreboardEl = document.getElementById("scoreboard");

const customTriviaInput = document.getElementById("custom-trivia-q");
const btnAddCustomTrivia = document.getElementById("btn-add-custom-trivia");

const controlsMatch = document.getElementById("controls-match");
const controlsTrivia = document.getElementById("controls-trivia");
const controlsQuien = document.getElementById("controls-quien");
const quienButtons = document.getElementById("quien-buttons");
const quienWaitingNote = document.getElementById("quien-waiting-note");

const trikiArea = document.getElementById("triki-area");
const trikiStatus = document.getElementById("triki-status");
const trikiBoardEl = document.getElementById("triki-board");
const btnTrikiReset = document.getElementById("btn-triki-reset");
const btnTrikiLobby = document.getElementById("btn-triki-lobby");

const ahorcadoArea = document.getElementById("ahorcado-area");
const ahorcadoStatus = document.getElementById("ahorcado-status");
const ahorcadoSetup = document.getElementById("ahorcado-setup");
const secretWordInput = document.getElementById("secret-word");
const secretHintInput = document.getElementById("secret-hint");
const btnStartAhorcado = document.getElementById("btn-start-ahorcado");
const ahorcadoPlay = document.getElementById("ahorcado-play");
const ahorcadoHint = document.getElementById("ahorcado-hint");
const ahorcadoWordEl = document.getElementById("ahorcado-word");
const ahorcadoKeyboard = document.getElementById("ahorcado-keyboard");
const btnAhorcadoReset = document.getElementById("btn-ahorcado-reset");
const btnAhorcadoLobby = document.getElementById("btn-ahorcado-lobby");

const bombaArea = document.getElementById("bomba-area");
const bombaStatus = document.getElementById("bomba-status");
const bombaTimerEl = document.getElementById("bomba-timer");
const bombaStrikesEl = document.getElementById("bomba-strikes");
const bombaSetup = document.getElementById("bomba-setup");
const bombaDifficultySelect = document.getElementById("bomba-difficulty");
const btnStartBomba = document.getElementById("btn-start-bomba");
const bombaDefuserView = document.getElementById("bomba-defuser-view");
const bombaModTitle = document.getElementById("bomba-mod-title");
const bombaModContent = document.getElementById("bomba-mod-content");
const bombaExpertView = document.getElementById("bomba-expert-view");
const bombaManualContent = document.getElementById("bomba-manual-content");
const btnBombaReset = document.getElementById("btn-bomba-reset");
const btnBombaLobby = document.getElementById("btn-bomba-lobby");

const memoriaArea = document.getElementById("memoria-area");
const memoriaStatus = document.getElementById("memoria-status");
const memoriaScoresEl = document.getElementById("memoria-scores");
const memoriaBoardEl = document.getElementById("memoria-board");
const btnMemoriaReset = document.getElementById("btn-memoria-reset");
const btnMemoriaLobby = document.getElementById("btn-memoria-lobby");

const triviaAnswerInput = document.getElementById("trivia-answer");
const questionArea = document.getElementById("question-area");
const waitingArea = document.getElementById("waiting-area");
const resultsRoom = document.getElementById("results-room");
const resultsSummary = document.getElementById("results-summary");
const resultsList = document.getElementById("results-list");

// Confeti y vibración suave
function celebrate() {
  if (navigator.vibrate) {
    navigator.vibrate([80, 40, 120]);
  }
  const colors = ["#ff5c8a", "#2ecc71", "#ffd166", "#5eead4", "#a78bfa"];
  for (let i = 0; i < 36; i++) {
    const piece = document.createElement("div");
    piece.className = "confetti-piece";
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.animationDuration = `${1.5 + Math.random() * 1.2}s`;
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 2800);
  }
}

// Marcador acumulado en la sala
function renderScoreboard(data) {
  const players = Object.keys(data.players || {});
  const scores = data.scores || {};
  if (players.length < 2) {
    scoreboardEl.classList.add("hidden");
    return;
  }
  scoreboardEl.classList.remove("hidden");
  scoreboardEl.textContent = "🏆 " + players.map((p) => `${p}: ${scores[p] || 0}`).join("  •  ");
}

function stopBombaTimer() {
  if (bombaTimerInterval) {
    clearInterval(bombaTimerInterval);
    bombaTimerInterval = null;
  }
  bombaTimerEl.classList.remove("danger-pulse");
}

function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

// Prellenar código de sala si viene en la URL (?sala=XXXXXX)
const urlParams = new URLSearchParams(window.location.search);
const prefillRoom = urlParams.get("sala");
if (prefillRoom) {
  roomCodeInput.value = prefillRoom.toUpperCase();
}

btnShareRoom.addEventListener("click", async () => {
  const shareUrl = `${window.location.origin}${window.location.pathname}?sala=${currentRoom}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    btnShareRoom.textContent = "✅ ¡Enlace copiado! Pégalo en WhatsApp";
    setTimeout(() => {
      btnShareRoom.textContent = "📲 Copiar enlace de sala para WhatsApp";
    }, 2500);
  } catch {
    prompt("Copia este enlace para compartir:", shareUrl);
  }
});

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove("hidden");
}

function showView(view) {
  viewLobby.classList.add("hidden");
  viewGame.classList.add("hidden");
  viewResults.classList.add("hidden");
  view.classList.remove("hidden");
}

function normalizeRoom(code) {
  return code.trim().toUpperCase();
}

// Función reutilizable para unirse a cualquier sala por código
async function joinRoomByCode(code) {
  const name = playerNameInput.value.trim();
  const cleanCode = normalizeRoom(code);

  if (!name) {
    return showError("Primero escribe tu nombre o apodo arriba.");
  }
  if (!cleanCode) {
    return showError("Escribe o selecciona un código de sala.");
  }
  lobbyError.classList.add("hidden");

  const roomRef = doc(db, "salas", cleanCode);
  const snap = await getDoc(roomRef);

  if (!snap.exists()) {
    return showError("Esa sala no existe. Revisa el código o crea una nueva.");
  }

  const data = snap.data();
  const existingTriki = data.triki || createInitialTriki("", "");
  const existingBomba = data.bomba || createInitialBomba("", "");
  const updatePayload = {
    [`players.${name}`]: { finished: false, answers: [] }
  };

  if (!existingTriki.playerO && existingTriki.playerX !== name) {
    updatePayload["triki.playerO"] = name;
  }
  if (!existingBomba.expertName && existingBomba.defuserName !== name) {
    updatePayload["bomba.expertName"] = name;
  }

  await updateDoc(roomRef, updatePayload);
  startSession(cleanCode, name, data.mode, data.round || 1);
}

// Escuchar salas disponibles en tiempo real (ignora las de más de 2 horas)
function listenAvailableRooms() {
  const salasRef = collection(db, "salas");
  const MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 horas

  onSnapshot(salasRef, (snapshot) => {
    const rooms = [];
    const now = Date.now();

    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const players = Object.keys(data.players || {});
      const createdAt = data.createdAt || 0;
      const isFresh = createdAt > 0 && (now - createdAt) < MAX_AGE_MS;

      if (players.length === 1 && isFresh) {
        rooms.push({
          id: docSnap.id,
          host: players[0],
          mode: data.mode,
          createdAt
        });
      }
    });

    rooms.sort((a, b) => b.createdAt - a.createdAt);

    if (rooms.length === 0) {
      availableRoomsList.innerHTML = `<p class="helper-text">No hay salas esperando. ¡Crea una nueva!</p>`;
      return;
    }

    availableRoomsList.innerHTML = "";
    rooms.forEach((room) => {
      const card = document.createElement("div");
      card.className = "room-card";
      card.innerHTML = `
        <div class="room-card-info">
          <strong>${room.id}</strong>
          <span>${room.host} • ${MODE_LABELS[room.mode] || room.mode}</span>
        </div>
        <div class="room-card-actions">
          <button class="btn-join-card">Unirme</button>
          <button class="btn-delete-card" title="Eliminar sala">🗑️</button>
        </div>
      `;
      card.querySelector(".btn-join-card").addEventListener("click", () => {
        joinRoomByCode(room.id);
      });
      card.querySelector(".btn-delete-card").addEventListener("click", async () => {
        await deleteDoc(doc(db, "salas", room.id));
      });
      availableRoomsList.appendChild(card);
    });
  });
}

listenAvailableRooms();

// Crear sala con código automático
document.getElementById("btn-create").addEventListener("click", async () => {
  const name = playerNameInput.value.trim();
  const mode = gameModeSelect.value;

  if (!name) return showError("Escribe tu nombre o apodo para crear la sala.");
  lobbyError.classList.add("hidden");

  const code = generateRoomCode();
  const roomRef = doc(db, "salas", code);
  await setDoc(roomRef, {
    mode,
    round: 1,
    createdAt: Date.now(),
    players: {
      [name]: { finished: false, answers: [] }
    },
    scores: {},
    customTrivia: [],
    triki: createInitialTriki(name, ""),
    ahorcado: createInitialAhorcado(name),
    bomba: createInitialBomba(name, "", "normal"),
    memoria: createInitialMemoria(name)
  });

  startSession(code, name, mode, 1);
});

// Unirse manualmente por código
document.getElementById("btn-join").addEventListener("click", () => {
  joinRoomByCode(roomCodeInput.value);
});

function startSession(code, name, mode, round) {
  currentRoom = code;
  currentPlayer = name;
  resetLocalRound(mode, round);

  const roomRef = doc(db, "salas", code);
  if (unsubscribe) unsubscribe();

  unsubscribe = onSnapshot(roomRef, (docSnap) => {
    if (!docSnap.exists()) return;
    const data = docSnap.data();
    const playersObj = data.players || {};
    playerNames = Object.keys(playersObj);
    renderScoreboard(data);

    if (Array.isArray(data.customTrivia)) {
      customTriviaList = data.customTrivia;
    }

    if ((data.round || 1) > currentRound) {
      resetLocalRound(data.mode, data.round);
    }

    if (currentMode === "triki") {
      renderTriki(data);
      return;
    }

    if (currentMode === "ahorcado") {
      renderAhorcado(data);
      return;
    }

    if (currentMode === "bomba") {
      renderBomba(data);
      return;
    }

    if (currentMode === "memoria") {
      renderMemoria(data);
      return;
    }

    if (currentMode === "quien") {
      renderQuienButtons();
    }

    const playersEntries = Object.entries(playersObj);
    const allFinished = playersEntries.length >= 2 && playersEntries.every(([, p]) => p.finished);

    if (allFinished) {
      renderResults(data);
      showView(viewResults);
    }
  });
}

function resetLocalRound(mode, round) {
  currentMode = mode;
  currentRound = round;
  currentIndex = 0;
  myAnswers = [];
  lastBeepedSecond = -1;
  stopBombaTimer();

  displayRoom.textContent = currentRoom;
  displayModeBadge.textContent = MODE_LABELS[mode] || mode;
  waitingArea.classList.add("hidden");
  questionArea.classList.add("hidden");
  trikiArea.classList.add("hidden");
  ahorcadoArea.classList.add("hidden");
  bombaArea.classList.add("hidden");
  memoriaArea.classList.add("hidden");

  if (mode === "triki") {
    trikiArea.classList.remove("hidden");
    displayProgress.textContent = "X vs O";
    showView(viewGame);
    return;
  }

  if (mode === "ahorcado") {
    ahorcadoArea.classList.remove("hidden");
    displayProgress.textContent = "6 intentos";
    showView(viewGame);
    return;
  }

  if (mode === "bomba") {
    bombaArea.classList.remove("hidden");
    displayProgress.textContent = "Asimétrico";
    showView(viewGame);
    return;
  }

  if (mode === "memoria") {
    memoriaArea.classList.remove("hidden");
    displayProgress.textContent = "8 parejas";
    showView(viewGame);
    return;
  }

  questionArea.classList.remove("hidden");
  controlsMatch.classList.toggle("hidden", mode !== "match");
  controlsTrivia.classList.toggle("hidden", mode !== "trivia");
  controlsQuien.classList.toggle("hidden", mode !== "quien");

  showView(viewGame);
  renderCurrentPrompt();
}

// =========================
// MEMORIA DE PAREJAS (4x4)
// =========================
function renderMemoria(data) {
  const players = Object.keys(data.players || {});
  const mem = data.memoria || createInitialMemoria(players[0] || "");
  const turnPlayer = mem.turnPlayer || players[0] || "";
  const isMyTurn = currentPlayer === turnPlayer;
  const pairs = mem.pairs || {};
  const matched = mem.matched || [];
  const flipped = mem.flipped || [];
  const deck = mem.deck || [];

  memoriaScoresEl.textContent = players
    .map((p) => `${p}: ${pairs[p] || 0} parejas`)
    .join("  •  ");

  if (players.length < 2) {
    memoriaStatus.textContent = "Esperando a que tu pareja se una...";
  } else if (mem.winner === "EMPATE") {
    memoriaStatus.textContent = "¡Empate 4 a 4! Nadie ganó esta ronda.";
  } else if (mem.winner) {
    memoriaStatus.textContent = `¡Ganó ${mem.winner}! 🎉`;
    const celKey = `mem-${currentRound}-${mem.winner}-${matched.length}`;
    if (lastCelebratedKey !== celKey) {
      lastCelebratedKey = celKey;
      celebrate();
    }
  } else {
    memoriaStatus.textContent = isMyTurn
      ? "Tu turno: voltea 2 cartas"
      : `Turno de ${turnPlayer}...`;
  }

  btnMemoriaReset.classList.toggle("hidden", !mem.winner);
  memoriaBoardEl.innerHTML = "";

  deck.forEach((emoji, idx) => {
    const btn = document.createElement("button");
    const isMatched = matched.includes(idx);
    const isFlipped = flipped.includes(idx);

    btn.className = "mem-card";
    if (isMatched) btn.classList.add("matched");
    else if (isFlipped) btn.classList.add("revealed");

    btn.textContent = isMatched || isFlipped ? emoji : "❓";

    const canClick =
      players.length >= 2 &&
      !mem.winner &&
      !mem.busy &&
      isMyTurn &&
      !isMatched &&
      !isFlipped &&
      flipped.length < 2;

    btn.disabled = !canClick;
    btn.addEventListener("click", () => handleMemoriaFlip(idx, data));
    memoriaBoardEl.appendChild(btn);
  });
}

async function handleMemoriaFlip(idx, data) {
  const players = Object.keys(data.players || {});
  const mem = data.memoria;
  if (!mem || mem.busy) return;

  const roomRef = doc(db, "salas", currentRoom);
  const flipped = [...(mem.flipped || []), idx];

  if (flipped.length === 1) {
    playBeep(700, 45);
    await updateDoc(roomRef, { "memoria.flipped": flipped });
    return;
  }

  // Ya van 2 cartas volteadas
  const [a, b] = flipped;
  const isMatch = mem.deck[a] === mem.deck[b];

  if (isMatch) {
    playBeep(1150, 90);
    const newMatched = [...(mem.matched || []), a, b];
    const newPairs = { ...(mem.pairs || {}) };
    newPairs[currentPlayer] = (newPairs[currentPlayer] || 0) + 1;

    const payload = {
      "memoria.matched": newMatched,
      "memoria.flipped": [],
      "memoria.pairs": newPairs
    };

    if (newMatched.length >= mem.deck.length) {
      const p1 = players[0];
      const p2 = players[1];
      const s1 = newPairs[p1] || 0;
      const s2 = newPairs[p2] || 0;
      if (s1 > s2) {
        payload["memoria.winner"] = p1;
        payload[`scores.${p1}`] = increment(1);
      } else if (s2 > s1) {
        payload["memoria.winner"] = p2;
        payload[`scores.${p2}`] = increment(1);
      } else {
        payload["memoria.winner"] = "EMPATE";
      }
    }

    await updateDoc(roomRef, payload);
  } else {
    playBeep(320, 90);
    await updateDoc(roomRef, {
      "memoria.flipped": flipped,
      "memoria.busy": true
    });

    const nextPlayer = players.find((p) => p !== currentPlayer) || currentPlayer;
    setTimeout(async () => {
      await updateDoc(roomRef, {
        "memoria.flipped": [],
        "memoria.turnPlayer": nextPlayer,
        "memoria.busy": false
      });
    }, 950);
  }
}

btnMemoriaReset.addEventListener("click", async () => {
  const roomRef = doc(db, "salas", currentRoom);
  await updateDoc(roomRef, {
    memoria: createInitialMemoria(currentPlayer)
  });
});

btnMemoriaLobby.addEventListener("click", () => {
  if (unsubscribe) unsubscribe();
  showView(viewLobby);
});

// =========================
// HABLAR PARA GANAR (BOMBA v10)
// =========================
function renderBomba(data) {
  const players = Object.keys(data.players || {});
  const bomba = data.bomba || createInitialBomba("", "", "normal");
  lastBombaState = bomba;

  const defuserName = bomba.defuserName || "";
  const expertName = bomba.expertName || "";
  const maxStrikes = bomba.maxStrikes || 2;
  const isDefuser = currentPlayer === defuserName;

  bombaStrikesEl.textContent = `Errores: ${bomba.strikes || 0} / ${maxStrikes}`;
  btnBombaReset.classList.toggle("hidden", bomba.status !== "won" && bomba.status !== "lost");

  stopBombaTimer();
  if (bomba.status === "playing") {
    const tick = () => {
      const remaining = Math.ceil((bomba.endAt - Date.now()) / 1000);
      bombaTimerEl.textContent = formatSeconds(remaining);

      if (remaining <= 15 && remaining > 0) {
        bombaTimerEl.classList.add("danger-pulse");
        if (remaining !== lastBeepedSecond) {
          lastBeepedSecond = remaining;
          playBeep(remaining <= 5 ? 1050 : 780, 65);
          if (remaining <= 5 && navigator.vibrate) navigator.vibrate(40);
        }
      } else {
        bombaTimerEl.classList.remove("danger-pulse");
      }

      if (remaining <= 0) {
        stopBombaTimer();
        if (isDefuser) {
          updateDoc(doc(db, "salas", currentRoom), {
            "bomba.status": "lost"
          });
        }
      }
    };
    tick();
    bombaTimerInterval = setInterval(tick, 250);
  } else if (bomba.status === "setup") {
    bombaTimerEl.textContent = formatSeconds(bomba.durationSec || 60);
  } else {
    bombaTimerEl.textContent = bomba.status === "won" ? "SAFE!" : "BOOM!";
  }

  if (!defuserName || !expertName || players.length < 2) {
    bombaStatus.textContent = "Esperando a que tu pareja se una...";
    bombaSetup.classList.add("hidden");
    bombaDefuserView.classList.add("hidden");
    bombaExpertView.classList.add("hidden");
    return;
  }

  if (bomba.status === "setup") {
    bombaDefuserView.classList.add("hidden");
    bombaExpertView.classList.add("hidden");
    if (isDefuser) {
      bombaStatus.textContent = "Eres el Desactivador (tú tocas la bomba)";
      bombaSetup.classList.remove("hidden");
    } else {
      bombaStatus.textContent = `Eres el Experto. Esperando a que ${defuserName} elija dificultad e inicie...`;
      bombaSetup.classList.add("hidden");
    }
    return;
  }

  bombaSetup.classList.add("hidden");

  if (bomba.status === "won") {
    bombaStatus.textContent = "¡Bomba desactivada en equipo! 🎉";
    bombaDefuserView.classList.add("hidden");
    bombaExpertView.classList.add("hidden");
    const celKey = `bomba-${currentRound}-won-${bomba.endAt}`;
    if (lastCelebratedKey !== celKey) {
      lastCelebratedKey = celKey;
      celebrate();
    }
    return;
  }

  if (bomba.status === "lost") {
    bombaStatus.textContent = `¡BOOM! Se acabó el tiempo o llegaron a ${maxStrikes} error(es).`;
    bombaDefuserView.classList.add("hidden");
    bombaExpertView.classList.add("hidden");
    return;
  }

  // Partida activa
  if (isDefuser) {
    bombaStatus.textContent = `Habla con ${expertName} para desactivar la bomba`;
    bombaExpertView.classList.add("hidden");
    bombaDefuserView.classList.remove("hidden");
    renderBombaDefuserModule(bomba);
  } else {
    bombaStatus.textContent = `Guía a ${defuserName} usando el manual`;
    bombaDefuserView.classList.add("hidden");
    bombaExpertView.classList.remove("hidden");
    renderBombaManual(bomba);
  }
}

function renderBombaManual(bomba) {
  const symMap = bomba.symbolMap || [];
  const symText = symMap.map((item) => `${item.sym} = <strong>${item.code}</strong>`).join(" &nbsp;|&nbsp; ");
  const seqMap = bomba.seqMap || {};
  const seqRules = BOMBA_COLORS.map(
    (col) => `• Si ves <strong>${BOMBA_COLOR_LABELS[col]}</strong> → presiona <strong>${BOMBA_COLOR_LABELS[seqMap[col] || col]}</strong>`
  ).join("<br/>");

  bombaManualContent.innerHTML = `
    <div class="bomba-manual-rule">
      <strong>1. Cables (4 cables):</strong><br/>
      • Si hay <strong>2 o más cables ROJOS</strong>: cortar el <strong>último rojo</strong>.<br/>
      • Si no, si el <strong>último cable (4º) es AMARILLO</strong>: cortar el <strong>1º cable</strong>.<br/>
      • Si no, si hay algún cable <strong>AZUL</strong>: cortar el <strong>primer azul</strong>.<br/>
      • En otro caso: cortar el <strong>2º cable</strong>.
    </div>
    <div class="bomba-manual-rule">
      <strong>2. Botón grande:</strong><br/>
      • Si es <strong>AZUL o VERDE</strong>: presionarlo cuando el último dígito del reloj sea <strong>PAR</strong> (0, 2, 4, 6, 8).<br/>
      • Si es <strong>ROJO o AMARILLO</strong>: presionarlo cuando el último dígito sea <strong>IMPAR</strong> (1, 3, 5, 7, 9).
    </div>
    <div class="bomba-manual-rule">
      <strong>3. Símbolo y clave (única de esta ronda):</strong><br/>
      ${symText}
    </div>
    <div class="bomba-manual-rule">
      <strong>4. Secuencia de colores (en orden):</strong><br/>
      ${seqRules}
    </div>
  `;
}

function renderBombaDefuserModule(bomba) {
  bombaModContent.innerHTML = "";
  const step = bomba.step || 0;
  bombaModTitle.textContent = `Módulo ${step + 1} / 4`;

  if (step === 0) {
    const wrap = document.createElement("div");
    wrap.className = "bomba-wires";
    bomba.wires.forEach((color, idx) => {
      const btn = document.createElement("button");
      btn.className = `wire-btn wire-${color}`;
      btn.textContent = `Cortar cable ${idx + 1} (${BOMBA_COLOR_LABELS[color]})`;
      btn.addEventListener("click", () => handleBombaAttempt(idx === bomba.correctWireIdx, bomba));
      wrap.appendChild(btn);
    });
    bombaModContent.appendChild(wrap);
  } else if (step === 1) {
    const btn = document.createElement("button");
    btn.className = `bomba-big-btn wire-${bomba.btnColor}`;
    btn.textContent = `PULSAR (${BOMBA_COLOR_LABELS[bomba.btnColor]})`;
    btn.addEventListener("click", () => {
      const remaining = Math.max(0, Math.ceil((bomba.endAt - Date.now()) / 1000));
      const isEven = (remaining % 10) % 2 === 0;
      const ok = bomba.btnNeedsEven ? isEven : !isEven;
      handleBombaAttempt(ok, bomba);
    });
    bombaModContent.appendChild(btn);
  } else if (step === 2) {
    const sym = document.createElement("div");
    sym.className = "bomba-symbol";
    sym.textContent = bomba.symbol;
    bombaModContent.appendChild(sym);

    const grid = document.createElement("div");
    grid.className = "bomba-code-grid";
    (bomba.symbolMap || []).forEach((item) => {
      const btn = document.createElement("button");
      btn.className = "btn secondary";
      btn.textContent = item.code;
      btn.addEventListener("click", () => handleBombaAttempt(item.code === bomba.correctCode, bomba));
      grid.appendChild(btn);
    });
    bombaModContent.appendChild(grid);
  } else {
    const display = document.createElement("div");
    display.className = "bomba-seq-display";
    (bomba.seqShow || []).forEach((col, i) => {
      const badge = document.createElement("span");
      badge.className = `seq-badge wire-${col}`;
      badge.textContent = BOMBA_COLOR_LABELS[col];
      display.appendChild(badge);
      if (i < (bomba.seqShow || []).length - 1) {
        const arrow = document.createElement("span");
        arrow.className = "seq-arrow";
        arrow.textContent = "→";
        display.appendChild(arrow);
      }
    });
    bombaModContent.appendChild(display);

    const prog = document.createElement("div");
    prog.className = "bomba-seq-progress";
    const curProg = bomba.seqProgress || 0;
    prog.textContent = `Progreso: ${curProg} / ${(bomba.seqAnswer || []).length}`;
    bombaModContent.appendChild(prog);

    const grid = document.createElement("div");
    grid.className = "bomba-seq-grid";
    BOMBA_COLORS.forEach((col) => {
      const btn = document.createElement("button");
      btn.className = `wire-btn wire-${col}`;
      btn.textContent = BOMBA_COLOR_LABELS[col];
      btn.addEventListener("click", () => handleBombaSeqClick(col, bomba));
      grid.appendChild(btn);
    });
    bombaModContent.appendChild(grid);
  }
}

async function handleBombaSeqClick(color, bomba) {
  const roomRef = doc(db, "salas", currentRoom);
  const answer = bomba.seqAnswer || [];
  const curProg = bomba.seqProgress || 0;
  const maxStrikes = bomba.maxStrikes || 2;

  if (color === answer[curProg]) {
    playBeep(1100 + curProg * 140, 80);
    const nextProg = curProg + 1;
    if (nextProg >= answer.length) {
      const payload = {
        "bomba.seqProgress": nextProg,
        "bomba.step": 4,
        "bomba.status": "won"
      };
      if (bomba.defuserName) payload[`scores.${bomba.defuserName}`] = increment(1);
      if (bomba.expertName) payload[`scores.${bomba.expertName}`] = increment(1);
      await updateDoc(roomRef, payload);
    } else {
      await updateDoc(roomRef, { "bomba.seqProgress": nextProg });
    }
  } else {
    playBeep(220, 220);
    const newStrikes = (bomba.strikes || 0) + 1;
    if (navigator.vibrate) navigator.vibrate(250);
    await updateDoc(roomRef, {
      "bomba.seqProgress": 0,
      "bomba.strikes": newStrikes,
      "bomba.status": newStrikes >= maxStrikes ? "lost" : "playing"
    });
  }
}

async function handleBombaAttempt(isCorrect, bomba) {
  const roomRef = doc(db, "salas", currentRoom);
  const maxStrikes = bomba.maxStrikes || 2;

  if (isCorrect) {
    playBeep(1200, 90);
    const nextStep = (bomba.step || 0) + 1;
    if (nextStep >= 4) {
      const payload = {
        "bomba.step": 4,
        "bomba.status": "won"
      };
      if (bomba.defuserName) payload[`scores.${bomba.defuserName}`] = increment(1);
      if (bomba.expertName) payload[`scores.${bomba.expertName}`] = increment(1);
      await updateDoc(roomRef, payload);
    } else {
      await updateDoc(roomRef, { "bomba.step": nextStep });
    }
  } else {
    playBeep(220, 220);
    const newStrikes = (bomba.strikes || 0) + 1;
    if (navigator.vibrate) navigator.vibrate(250);
    await updateDoc(roomRef, {
      "bomba.strikes": newStrikes,
      "bomba.status": newStrikes >= maxStrikes ? "lost" : "playing"
    });
  }
}

btnStartBomba.addEventListener("click", async () => {
  const diffKey = bombaDifficultySelect.value || "normal";
  const diff = BOMBA_DIFFICULTIES[diffKey] || BOMBA_DIFFICULTIES.normal;
  const old = lastBombaState || {};
  const newBomba = createInitialBomba(old.defuserName || currentPlayer, old.expertName || "", diffKey);

  const roomRef = doc(db, "salas", currentRoom);
  lastBeepedSecond = -1;
  await updateDoc(roomRef, {
    bomba: {
      ...newBomba,
      status: "playing",
      endAt: Date.now() + diff.duration * 1000
    }
  });
});

btnBombaReset.addEventListener("click", async () => {
  const roomRef = doc(db, "salas", currentRoom);
  const old = lastBombaState || {};
  const nextDefuser = old.expertName || currentPlayer;
  const nextExpert = old.defuserName || playerNames.find((p) => p !== nextDefuser) || "";

  lastBeepedSecond = -1;
  await updateDoc(roomRef, {
    bomba: createInitialBomba(nextDefuser, nextExpert, old.difficulty || "normal")
  });
});

btnBombaLobby.addEventListener("click", () => {
  stopBombaTimer();
  if (unsubscribe) unsubscribe();
  showView(viewLobby);
});

// RENDER DE EL MUÑECO QUEMADO (AHORCADO) — Sin revelar la palabra nunca
function renderAhorcado(data) {
  const players = Object.keys(data.players || {});
  const hm = data.ahorcado || createInitialAhorcado(players[0] || "");
  const setterName = hm.setterName || players[0] || "Jugador 1";
  const guesserName = players.find((p) => p !== setterName) || "tu pareja";
  const isSetter = currentPlayer === setterName;

  btnAhorcadoReset.classList.toggle("hidden", hm.status !== "won" && hm.status !== "lost");

  for (let i = 1; i <= MAX_WRONG; i++) {
    const part = document.getElementById(`hm-part-${i}`);
    if (part) part.classList.toggle("hidden", i > hm.wrong);
  }

  if (hm.status === "setup") {
    ahorcadoPlay.classList.add("hidden");
    if (isSetter) {
      ahorcadoStatus.textContent = "Te toca poner la palabra secreta";
      ahorcadoSetup.classList.remove("hidden");
    } else {
      ahorcadoStatus.textContent = `Esperando a que ${setterName} escriba la palabra secreta...`;
      ahorcadoSetup.classList.add("hidden");
    }
    return;
  }

  ahorcadoSetup.classList.add("hidden");
  ahorcadoPlay.classList.remove("hidden");
  displayProgress.textContent = `${hm.wrong} / ${MAX_WRONG} errores`;
  ahorcadoHint.textContent = hm.hint ? `Pista: ${hm.hint}` : "";

  const displayWord = hm.word
    .split("")
    .map((ch) => {
      if (ch === " ") return "  ";
      if (hm.guessed.includes(ch)) return ch;
      return "_";
    })
    .join(" ");

  ahorcadoWordEl.style.fontSize = hm.word.length > 10 ? "1.15rem" : "1.6rem";
  ahorcadoWordEl.style.letterSpacing = hm.word.length > 10 ? "0.18rem" : "0.3rem";
  ahorcadoWordEl.textContent = displayWord;

  if (hm.status === "won") {
    ahorcadoStatus.textContent = `¡${guesserName} adivinó la palabra! 🎉`;
    const celKey = `hm-${currentRound}-${hm.word}-${hm.guessed.length}`;
    if (lastCelebratedKey !== celKey) {
      lastCelebratedKey = celKey;
      celebrate();
    }
  } else if (hm.status === "lost") {
    ahorcadoStatus.textContent = `¡Se quemó el muñeco! No lograron adivinarla.`;
  } else if (isSetter) {
    ahorcadoStatus.textContent = `${guesserName} está intentando adivinar...`;
  } else {
    ahorcadoStatus.textContent = "Adivina la palabra letra por letra:";
  }

  ahorcadoKeyboard.innerHTML = "";
  if (isSetter || hm.status !== "playing") {
    ahorcadoKeyboard.classList.add("hidden");
    return;
  }
  ahorcadoKeyboard.classList.remove("hidden");

  ALPHABET.forEach((letter) => {
    const btn = document.createElement("button");
    btn.className = "key-btn";
    btn.textContent = letter;
    const already = hm.guessed.includes(letter);

    if (already) {
      btn.classList.add(hm.word.includes(letter) ? "correct" : "wrong");
    }
    btn.disabled = already;

    btn.addEventListener("click", () => handleGuessLetter(letter, hm));
    ahorcadoKeyboard.appendChild(btn);
  });
}

btnStartAhorcado.addEventListener("click", async () => {
  const cleanWord = normalizeWord(secretWordInput.value);
  const hint = secretHintInput.value.trim();
  if (!cleanWord || cleanWord.length < 2) {
    ahorcadoStatus.textContent = "Escribe una palabra de al menos 2 letras.";
    return;
  }

  const roomRef = doc(db, "salas", currentRoom);
  const snap = await getDoc(roomRef);
  const hm = snap.data().ahorcado || createInitialAhorcado(currentPlayer);

  secretWordInput.value = "";
  secretHintInput.value = "";

  await updateDoc(roomRef, {
    ahorcado: {
      ...hm,
      setterName: currentPlayer,
      word: cleanWord,
      hint,
      guessed: [],
      wrong: 0,
      status: "playing"
    }
  });
});

async function handleGuessLetter(letter, hm) {
  const newGuessed = [...hm.guessed, letter];
  const isWrong = !hm.word.includes(letter);
  const newWrong = hm.wrong + (isWrong ? 1 : 0);

  const uniqueLetters = [...new Set(hm.word.replace(/ /g, "").split(""))];
  const won = uniqueLetters.every((ch) => newGuessed.includes(ch));
  const lost = newWrong >= MAX_WRONG;

  let status = "playing";
  if (won) status = "won";
  else if (lost) status = "lost";

  const roomRef = doc(db, "salas", currentRoom);
  const payload = {
    ahorcado: {
      ...hm,
      guessed: newGuessed,
      wrong: newWrong,
      status
    }
  };
  if (won) {
    payload[`scores.${currentPlayer}`] = increment(1);
  }
  await updateDoc(roomRef, payload);
}

btnAhorcadoReset.addEventListener("click", async () => {
  const roomRef = doc(db, "salas", currentRoom);
  const snap = await getDoc(roomRef);
  const data = snap.data();
  const players = Object.keys(data.players || {});
  const hm = data.ahorcado || createInitialAhorcado(players[0] || "");
  const nextSetter = players.find((p) => p !== hm.setterName) || currentPlayer;

  await updateDoc(roomRef, {
    ahorcado: createInitialAhorcado(nextSetter)
  });
});

btnAhorcadoLobby.addEventListener("click", () => {
  if (unsubscribe) unsubscribe();
  showView(viewLobby);
});

// RENDER DE TRIKI — 100% basado en playerX y playerO guardados en Firestore
function renderTriki(data) {
  const players = Object.keys(data.players || {});
  const triki = data.triki || createInitialTriki("", "");
  const board = triki.board || ["", "", "", "", "", "", "", "", ""];

  const xName = triki.playerX || "";
  const oName = triki.playerO || "";

  let mySymbol = "";
  if (currentPlayer === xName) mySymbol = "X";
  else if (currentPlayer === oName) mySymbol = "O";

  if (!xName || !oName || players.length < 2) {
    trikiStatus.textContent = `Eres ${mySymbol || "X"}. Esperando a que tu pareja se una...`;
  } else if (triki.winner === "EMPATE") {
    trikiStatus.textContent = "¡Empate! Nadie ganó esta ronda.";
  } else if (triki.winner) {
    const winName = triki.winner === "X" ? xName : oName;
    trikiStatus.textContent = `¡Ganó ${winName} (${triki.winner})!`;
    const celKey = `triki-${currentRound}-${triki.board.join("")}`;
    if (lastCelebratedKey !== celKey) {
      lastCelebratedKey = celKey;
      celebrate();
    }
  } else {
    const turnName = triki.turn === "X" ? xName : oName;
    const isMyTurn = triki.turn === mySymbol;
    trikiStatus.textContent = isMyTurn
      ? `Tu turno (${mySymbol})`
      : `Turno de ${turnName} (${triki.turn})`;
  }

  btnTrikiReset.classList.toggle("hidden", !triki.winner);
  trikiBoardEl.innerHTML = "";

  board.forEach((cell, idx) => {
    const btn = document.createElement("button");
    btn.className = `triki-cell ${cell ? cell.toLowerCase() : ""}`;
    btn.textContent = cell;

    const canPlay =
      Boolean(xName) &&
      Boolean(oName) &&
      !triki.winner &&
      cell === "" &&
      mySymbol !== "" &&
      triki.turn === mySymbol;

    btn.disabled = !canPlay;
    btn.addEventListener("click", () => handleTrikiMove(idx, board, mySymbol, xName, oName));
    trikiBoardEl.appendChild(btn);
  });
}

async function handleTrikiMove(idx, board, symbol, xName, oName) {
  const newBoard = [...board];
  newBoard[idx] = symbol;
  const winner = checkTrikiWinner(newBoard);
  const nextTurn = symbol === "X" ? "O" : "X";

  const roomRef = doc(db, "salas", currentRoom);
  const payload = {
    triki: {
      board: newBoard,
      playerX: xName,
      playerO: oName,
      turn: nextTurn,
      winner
    }
  };
  if (winner === "X" || winner === "O") {
    const winnerName = winner === "X" ? xName : oName;
    payload[`scores.${winnerName}`] = increment(1);
  }
  await updateDoc(roomRef, payload);
}

btnTrikiReset.addEventListener("click", async () => {
  const roomRef = doc(db, "salas", currentRoom);
  const snap = await getDoc(roomRef);
  const data = snap.data();
  const players = Object.keys(data.players || {});
  const oldTriki = data.triki || {};
  const oldX = oldTriki.playerX || players[0] || "";
  const oldO = oldTriki.playerO || players.find((p) => p !== oldX) || "";

  await updateDoc(roomRef, {
    triki: createInitialTriki(oldO || oldX, oldX)
  });
});

btnTrikiLobby.addEventListener("click", () => {
  if (unsubscribe) unsubscribe();
  showView(viewLobby);
});

// RESTO DE MODOS (Match, Trivia con preguntas propias y ¿Quién es más probable?)
function getActiveItems(mode) {
  const base = CONTENT[mode] || [];
  if (mode === "trivia") {
    return [...base, ...customTriviaList];
  }
  return base;
}

function renderQuienButtons() {
  quienButtons.innerHTML = "";
  if (playerNames.length < 2) {
    quienWaitingNote.classList.remove("hidden");
    return;
  }
  quienWaitingNote.classList.add("hidden");

  playerNames.slice(0, 2).forEach((pName) => {
    const btn = document.createElement("button");
    btn.className = "btn choice";
    btn.textContent = pName;
    btn.addEventListener("click", () => submitAnswer(pName));
    quienButtons.appendChild(btn);
  });
}

function renderCurrentPrompt() {
  const items = getActiveItems(currentMode);
  if (currentIndex >= items.length) {
    finishPlayerTurn();
    return;
  }
  displayProgress.textContent = `${currentIndex + 1} / ${items.length}`;
  promptText.textContent = items[currentIndex];
  triviaAnswerInput.value = "";
  if (currentMode === "quien") renderQuienButtons();
}

function submitAnswer(value) {
  myAnswers.push(value);
  currentIndex++;
  renderCurrentPrompt();
}

async function finishPlayerTurn() {
  questionArea.classList.add("hidden");
  waitingArea.classList.remove("hidden");

  const roomRef = doc(db, "salas", currentRoom);
  await updateDoc(roomRef, {
    [`players.${currentPlayer}`]: {
      finished: true,
      answers: myAnswers
    }
  });
}

document.getElementById("btn-yes").addEventListener("click", () => submitAnswer("SI"));
document.getElementById("btn-no").addEventListener("click", () => submitAnswer("NO"));
document.getElementById("btn-send-trivia").addEventListener("click", () => {
  const val = triviaAnswerInput.value.trim();
  if (!val) return;
  submitAnswer(val);
});

// Agregar pregunta personalizada en tiempo real a la Trivia
btnAddCustomTrivia.addEventListener("click", async () => {
  const newQ = customTriviaInput.value.trim();
  if (!newQ || !currentRoom) return;

  const updatedList = [...customTriviaList, newQ];
  const roomRef = doc(db, "salas", currentRoom);
  await updateDoc(roomRef, {
    customTrivia: updatedList
  });

  customTriviaInput.value = "";
  displayProgress.textContent = `${currentIndex + 1} / ${getActiveItems("trivia").length}`;
});

function renderResults(data) {
  resultsRoom.textContent = currentRoom;
  resultsList.innerHTML = "";
  resultsSummary.textContent = "";

  const items = data.mode === "trivia"
    ? [...(CONTENT.trivia || []), ...(data.customTrivia || [])]
    : (CONTENT[data.mode] || []);
  const players = Object.entries(data.players || {});
  let coincidences = 0;

  items.forEach((prompt, idx) => {
    const div = document.createElement("div");
    div.className = "result-item";

    if (data.mode === "match") {
      const bothYes = players.every(([, p]) => p.answers[idx] === "SI");
      if (bothYes) coincidences++;
      div.innerHTML = `
        <strong>${prompt} ${bothYes ? '<span class="match-badge">¡MATCH!</span>' : ""}</strong>
        <div>${players.map(([name, p]) => `${name}: ${p.answers[idx] === "SI" ? "Sí" : "Paso"}`).join(" • ")}</div>
      `;
    } else if (data.mode === "quien") {
      const firstAns = players[0]?.[1]?.answers[idx];
      const sameVote = players.every(([, p]) => p.answers[idx] === firstAns);
      if (sameVote) coincidences++;
      div.innerHTML = `
        <strong>${prompt} ${sameVote ? '<span class="match-badge">¡COINCIDIERON!</span>' : ""}</strong>
        <div>${players.map(([name, p]) => `${name} votó por: ${p.answers[idx]}`).join(" • ")}</div>
      `;
    } else {
      div.innerHTML = `
        <strong>${prompt}</strong>
        ${players.map(([name, p]) => `<div>${name}: ${p.answers[idx]}</div>`).join("")}
      `;
    }

    resultsList.appendChild(div);
  });

  if (data.mode === "match") {
    resultsSummary.textContent = `Tuvieron ${coincidences} de ${items.length} matches.`;
  } else if (data.mode === "quien") {
    resultsSummary.textContent = `Coincidieron en ${coincidences} de ${items.length} preguntas.`;
  }
}

// Nueva ronda en la misma sala
document.getElementById("btn-next-round").addEventListener("click", async () => {
  const newMode = nextGameModeSelect.value;
  const newRound = currentRound + 1;
  const roomRef = doc(db, "salas", currentRoom);

  const resetPlayers = {};
  playerNames.forEach((pName) => {
    resetPlayers[pName] = { finished: false, answers: [] };
  });

  const payload = {
    mode: newMode,
    round: newRound,
    players: resetPlayers
  };
  if (newMode === "triki") {
    const otherPlayer = playerNames.find((p) => p !== currentPlayer) || "";
    payload.triki = createInitialTriki(currentPlayer, otherPlayer);
  }
  if (newMode === "ahorcado") {
    payload.ahorcado = createInitialAhorcado(currentPlayer);
  }
  if (newMode === "bomba") {
    const otherPlayer = playerNames.find((p) => p !== currentPlayer) || "";
    payload.bomba = createInitialBomba(currentPlayer, otherPlayer, "normal");
  }
  if (newMode === "memoria") {
    payload.memoria = createInitialMemoria(currentPlayer);
  }

  await updateDoc(roomRef, payload);
});

document.getElementById("btn-restart").addEventListener("click", () => {
  stopBombaTimer();
  if (unsubscribe) unsubscribe();
  showView(viewLobby);
});
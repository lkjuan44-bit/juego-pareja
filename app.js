import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// PEGA AQUÍ TU CONFIGURACIÓN DE FIREBASE
const firebaseConfig = {
  apiKey: "AIzaSyAU8Ic9gpVftlYew4QlXMU9abQ9xWX9ktU",
  authDomain: "juego-pareja-fa493.firebaseapp.com",
  projectId: "juego-pareja-fa493",
  storageBucket: "juego-pareja-fa493.firebasestorage.app",
  messagingSenderId: "132246592643",
  appId: "1:132246592643:web:4f6ab1519eaa9a2dde0fb6"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// Bancos de preguntas/planes (fácil de editar)
const CONTENT = {
  match: [
    "Ver una película en casa con pizza y manta",
    "Salir a comer helado y caminar sin rumbo",
    "Hacer una noche de juegos de mesa",
    "Cocinar juntos una receta nueva",
    "Ir a ver el atardecer en un mirador",
    "Maratón de nuestra serie favorita"
  ],
  trivia: [
    "¿Qué es lo que más te gusta hacer conmigo?",
    "¿Cuál fue tu comida favorita que hemos compartido?",
    "¿Qué lugar sueñas que visitemos juntos?",
    "¿Cuál es la canción que te recuerda a nosotros?"
  ]
};

// Estado local de la sesión actual
let currentRoom = "";
let currentPlayer = "";
let currentMode = "match";
let currentIndex = 0;
let myAnswers = [];
let unsubscribe = null;

// Referencias al DOM
const viewLobby = document.getElementById("view-lobby");
const viewGame = document.getElementById("view-game");
const viewResults = document.getElementById("view-results");

const playerNameInput = document.getElementById("player-name");
const roomCodeInput = document.getElementById("room-code");
const gameModeSelect = document.getElementById("game-mode");
const lobbyError = document.getElementById("lobby-error");

const displayRoom = document.getElementById("display-room");
const displayProgress = document.getElementById("display-progress");
const promptText = document.getElementById("prompt-text");
const controlsMatch = document.getElementById("controls-match");
const controlsTrivia = document.getElementById("controls-trivia");
const triviaAnswerInput = document.getElementById("trivia-answer");
const questionArea = document.getElementById("question-area");
const waitingArea = document.getElementById("waiting-area");
const resultsRoom = document.getElementById("results-room");
const resultsList = document.getElementById("results-list");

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

// Crear sala nueva
document.getElementById("btn-create").addEventListener("click", async () => {
  const name = playerNameInput.value.trim();
  const code = normalizeRoom(roomCodeInput.value);
  const mode = gameModeSelect.value;

  if (!name || !code) return showError("Escribe tu nombre y un código de sala.");
  lobbyError.classList.add("hidden");

  const roomRef = doc(db, "salas", code);
  await setDoc(roomRef, {
    mode,
    createdAt: Date.now(),
    players: {
      [name]: { finished: false, answers: [] }
    }
  });

  startSession(code, name, mode);
});

// Unirse a sala existente
document.getElementById("btn-join").addEventListener("click", async () => {
  const name = playerNameInput.value.trim();
  const code = normalizeRoom(roomCodeInput.value);

  if (!name || !code) return showError("Escribe tu nombre y el código de sala.");
  lobbyError.classList.add("hidden");

  const roomRef = doc(db, "salas", code);
  const snap = await getDoc(roomRef);

  if (!snap.exists()) {
    return showError("Esa sala no existe. Revisa el código o créala.");
  }

  const data = snap.data();
  await updateDoc(roomRef, {
    [`players.${name}`]: { finished: false, answers: [] }
  });

  startSession(code, name, data.mode);
});

function startSession(code, name, mode) {
  currentRoom = code;
  currentPlayer = name;
  currentMode = mode;
  currentIndex = 0;
  myAnswers = [];

  displayRoom.textContent = code;
  questionArea.classList.remove("hidden");
  waitingArea.classList.add("hidden");

  controlsMatch.classList.toggle("hidden", mode !== "match");
  controlsTrivia.classList.toggle("hidden", mode !== "trivia");

  showView(viewGame);
  renderCurrentPrompt();

  // Escuchar cambios en tiempo real
  const roomRef = doc(db, "salas", code);
  if (unsubscribe) unsubscribe();
  unsubscribe = onSnapshot(roomRef, (docSnap) => {
    if (!docSnap.exists()) return;
    const data = docSnap.data();
    const players = Object.entries(data.players || {});
    const allFinished = players.length >= 2 && players.every(([, p]) => p.finished);

    if (allFinished) {
      renderResults(data);
      showView(viewResults);
    }
  });
}

function renderCurrentPrompt() {
  const items = CONTENT[currentMode];
  if (currentIndex >= items.length) {
    finishPlayerTurn();
    return;
  }
  displayProgress.textContent = `${currentIndex + 1} / ${items.length}`;
  promptText.textContent = items[currentIndex];
  triviaAnswerInput.value = "";
}

async function submitAnswer(value) {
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

function renderResults(data) {
  resultsRoom.textContent = currentRoom;
  resultsList.innerHTML = "";
  const items = CONTENT[data.mode];
  const players = Object.entries(data.players);

  items.forEach((prompt, idx) => {
    const div = document.createElement("div");
    div.className = "result-item";

    if (data.mode === "match") {
      const bothYes = players.every(([, p]) => p.answers[idx] === "SI");
      div.innerHTML = `
        <strong>${prompt} ${bothYes ? '<span class="match-badge">¡MATCH!</span>' : ""}</strong>
        <div>${players.map(([name, p]) => `${name}: ${p.answers[idx] === "SI" ? "Sí" : "Paso"}`).join(" • ")}</div>
      `;
    } else {
      div.innerHTML = `
        <strong>${prompt}</strong>
        ${players.map(([name, p]) => `<div>${name}: ${p.answers[idx]}</div>`).join("")}
      `;
    }

    resultsList.appendChild(div);
  });
}

document.getElementById("btn-restart").addEventListener("click", () => {
  if (unsubscribe) unsubscribe();
  showView(viewLobby);
});
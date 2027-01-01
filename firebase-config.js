// firebase-config.js
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCpxd2dgugqiDzlA6WmqemlVOLgP4i_XCU",
  authDomain: "hkmccsg.firebaseapp.com",
  projectId: "hkmccsg",
  storageBucket: "hkmccsg.firebasestorage.app",
  messagingSenderId: "672802745598",
  appId: "1:672802745598:web:c7b6ee33501accc1d2c9af",
  measurementId: "G-H9Z8G9Y7FP"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);



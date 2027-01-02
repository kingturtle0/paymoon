// Firebase 로그인과 저장. 화면 코드는 이 파일의 함수만 쓴다.
import { initializeApp } from './vendor/firebase-app.js';
import {
  initializeAuth, indexedDBLocalPersistence, connectAuthEmulator, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut,
} from './vendor/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, doc, collection, onSnapshot,
  writeBatch, deleteField, FieldPath, waitForPendingWrites, terminate, clearIndexedDbPersistence, getDocsFromServer,
} from './vendor/firebase-firestore.js';
import { emulator, firebaseConfig } from './firebase-config.js';
import { diff, fromDocs } from './sync.js';

export const configured = Boolean(firebaseConfig);
let auth;
let db;
if (configured) {
  const app = initializeApp(firebaseConfig);
  auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  auth.languageCode = 'ko';
  // 오프라인에서도 적을 수 있게 기기에 사본을 둔다. 로그아웃하면 지운다.
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8085);
  }
}

const MESSAGES = {
  'auth/invalid-credential': '이메일이나 비밀번호가 맞지 않아요.',
  'auth/user-not-found': '이메일이나 비밀번호가 맞지 않아요.',
  'auth/wrong-password': '이메일이나 비밀번호가 맞지 않아요.',
  'auth/invalid-email': '이메일 주소를 확인해 주세요.',
  'auth/missing-email': '이메일을 입력해 주세요.',
  'auth/missing-password': '비밀번호를 입력해 주세요.',
  'auth/email-already-in-use': '이미 가입한 이메일이에요. 로그인해 주세요.',
  'auth/weak-password': '비밀번호는 8자 이상으로 정해 주세요.',
  'auth/password-does-not-meet-requirements': '비밀번호를 더 길고 복잡하게 정해 주세요.',
  'auth/too-many-requests': '시도가 너무 많아요. 잠시 뒤에 다시 해주세요.',
  'auth/network-request-failed': '인터넷 연결을 확인해 주세요.',
  'auth/operation-not-allowed': '지금은 새로 가입할 수 없어요.',
  'auth/admin-restricted-operation': '지금은 새로 가입할 수 없어요.',
  'auth/user-disabled': '사용이 중지된 계정이에요.',
};
export const explain = (e) => MESSAGES[e?.code] ?? `문제가 생겼어요. 잠시 뒤에 다시 해주세요. (${e?.code ?? '알 수 없음'})`;

export const watchUser = (fn) => onAuthStateChanged(auth, fn);
export const signIn = (email, password) => signInWithEmailAndPassword(auth, email, password);
export async function signUp(email, password) {
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  await sendEmailVerification(user);
}
export const resendVerification = () => sendEmailVerification(auth.currentUser);
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);
/** 메일의 링크를 눌렀는지 다시 확인한다. 서버 규칙은 토큰을 보므로 토큰도 새로 받는다. */
export async function checkVerified() {
  await auth.currentUser.reload();
  if (auth.currentUser.emailVerified) await auth.currentUser.getIdToken(true);
  return auth.currentUser.emailVerified;
}

/** 이 기기에 남은 사본까지 지우고 로그아웃한다. */
export async function leave() {
  await signOut(auth);
  await terminate(db);
  await clearIndexedDbPersistence(db).catch(() => {});
}

const userDoc = (uid) => doc(db, 'users', uid);
const monthsOf = (uid) => collection(db, 'users', uid, 'months');

/**
 * 계정의 데이터를 지켜본다. onData({ state, exists, synced, pending })
 * synced가 true가 되기 전에는 "계정이 비어 있다"고 판단하면 안 된다.
 */
export function watchData(uid, onData, onError) {
  let settings = null;
  let months = null;
  let timer = null;
  let stopped = false;
  const emit = () => {
    clearTimeout(timer);
    // 설정과 내역이 함께 바뀌면 두 번 불린다. 한 번에 모아서 알린다.
    timer = setTimeout(() => {
      if (stopped || !settings || !months) return;
      const synced = !settings.metadata.fromCache && !months.metadata.fromCache;
      let state;
      try { state = fromDocs(settings.data(), months.docs.map((d) => d.data())); } catch (e) { onError(e); return; }
      onData({ state, exists: settings.exists() || !months.empty, synced, pending: settings.metadata.hasPendingWrites || months.metadata.hasPendingWrites });
    }, 0);
  };
  const fail = (e) => { if (!stopped) onError(e); };
  const options = { includeMetadataChanges: true };
  const stops = [onSnapshot(userDoc(uid), options, (s) => { settings = s; emit(); }, fail), onSnapshot(monthsOf(uid), options, (s) => { months = s; emit(); }, fail)];
  return () => { stopped = true; clearTimeout(timer); stops.forEach((f) => f()); };
}

/** 바뀐 부분만 한 번에 저장한다. 전부 저장되거나 전부 저장되지 않는다. 오프라인이면 연결될 때 끝난다. */
export function write(uid, prev, next) {
  const d = diff(prev, next);
  if (d.empty) return Promise.resolve();
  const batch = writeBatch(db);
  const fields = Object.keys(d.settings);
  if (fields.length) batch.set(userDoc(uid), d.settings, { mergeFields: fields });
  for (const [month, txs] of d.months) {
    batch.set(doc(monthsOf(uid), month), { txs: Object.fromEntries([...txs].map(([id, t]) => [id, t ?? deleteField()])) },
      { mergeFields: [...txs.keys()].map((id) => new FieldPath('txs', id)) });
  }
  return batch.commit();
}

export const settled = () => waitForPendingWrites(db);
/** 서버에 실제로 들어간 내역 수. 기기 사본은 세지 않는다. */
export async function countOnServer(uid) {
  return (await getDocsFromServer(monthsOf(uid))).docs.reduce((n, d) => n + Object.keys(d.data().txs ?? {}).length, 0);
}

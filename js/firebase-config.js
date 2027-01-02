// Firebase 콘솔 > 프로젝트 설정 > 내 앱에서 복사한다. 이 값은 비밀이 아니다. 접근은 firestore.rules가 막는다.
const production = {
  apiKey: 'AIzaSyDgahAC4hnOV4cWQmCFwjYbUB06MEiKS7M',
  authDomain: 'paymoon-860db.firebaseapp.com',
  projectId: 'paymoon-860db',
  appId: '1:707245712242:web:b176e66ffb3542393973eb',
};

// 시험 서버는 내 컴퓨터에서 ?emulator를 붙였을 때만 쓴다.
export const emulator = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('emulator');
export const firebaseConfig = emulator ? { projectId: 'demo-paymoon', apiKey: 'demo', authDomain: 'localhost' } : production;

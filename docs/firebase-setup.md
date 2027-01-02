# Firebase 준비

[콘솔](https://console.firebase.google.com)에서 한 번만 한다. 무료(Spark) 요금제로 충분하고 카드를 등록하지 않는다.

1. **프로젝트 만들기.** Google 애널리틱스는 끈다.
2. **Authentication > 시작하기 > 이메일/비밀번호** 사용 설정. "이메일 링크"는 켜지 않는다.
3. Authentication > 설정 > **승인된 도메인**에 `kingturtle0.github.io` 추가.
4. **Firestore Database > 데이터베이스 만들기.** Standard 버전, 위치는 `asia-northeast3`(서울), **프로덕션 모드**. 위치는 나중에 바꿀 수 없다.
5. Firestore > **규칙**에 저장소의 `firestore.rules` 내용을 그대로 붙여 넣고 게시.
6. Firestore > 데이터 > 컬렉션 시작. 컬렉션 ID는 `allowed`, 문서 ID는 **쓸 사람의 이메일(모두 소문자)**, 필드는 아무것이나 하나(예: `ok` = true). 사람마다 문서 하나.
7. 프로젝트 설정 > 내 앱 > **웹(</>)** 추가. 호스팅은 켜지 않는다. 나오는 `firebaseConfig`를 `js/firebase-config.js`의 `production`에 넣는다.

`firebaseConfig`는 비밀이 아니다. 비밀번호와 서비스 계정 키(JSON 파일)는 비밀이므로 저장소나 대화에 올리지 않는다.

쓸 사람이 모두 가입한 뒤에는 Authentication > 설정 > 사용자 작업에서 가입을 꺼도 된다.

## 알아둘 점

- Firebase 프로젝트 관리자는 콘솔에서 모든 사용자의 내역을 볼 수 있다. 쓰는 사람에게 미리 알린다.
- 규칙을 고치면 콘솔에도 다시 게시해야 한다. 앱 배포로는 바뀌지 않는다.

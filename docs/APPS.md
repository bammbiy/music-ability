# 설치하는 앱

컴퓨터 프로그램과 Android, iOS 앱의 구조, 만드는 방법, 배포 전에 필요한 것을 정리한 문서입니다. 웹 버전 배포는 [DEPLOY.md](DEPLOY.md)에 있습니다.

## 구조

네 가지 모두 `server/`와 `public/`을 그대로 씁니다. 점수 계산이나 화면을 고치면 웹과 앱에 같이 반영됩니다.

| 종류 | 서버 코드가 도는 곳 | 저장 | 앱마다 따로 있는 코드 |
| --- | --- | --- | --- |
| 웹 | Node 서버 | SQLite | 없음 |
| 컴퓨터 | Electron 안의 Node, `127.0.0.1:43117`에서만 접속 | 앱 폴더의 SQLite | `apps/desktop/main.mjs` |
| Android, iOS | 앱 안의 웹 화면(`apps/mobile/web`) | 앱의 localStorage | `apps/android`, `apps/ios` |

휴대폰에는 Node가 없습니다. 그래서 `npm run build:mobile`이 `server/`를 `apps/mobile/dist`로 복사하면서 `node:` 모듈을 `apps/mobile/web/shim`의 작은 대체 코드로 바꾸고, `server/store.js`를 localStorage용(`apps/mobile/web/store.js`)으로 바꿉니다. `app.html`이 이 서버 코드를 돌리고, 원래 화면은 그 안의 프레임에 나옵니다. 네이티브 코드는 외부 요청, 로그인 브라우저, 외부 링크 열기만 맡습니다.

`server/`를 고칠 때 지킬 것:

- 새 `node:` 모듈이나 함수를 쓰면 `shim`에도 넣습니다. 대체 코드가 없는 모듈은 빌드가 멈춥니다.
- `server/store.js`에 함수를 넣으면 `apps/mobile/web/store.js`에도 넣고 `tests/mobile.test.js`에 확인을 추가합니다.
- 새 외부 주소는 `HttpBridge.java`와 `HttpBridge.swift`의 허용 목록에 넣습니다.
- 화면 코드에서 `/api/`를 부를 때는 `fetch` 대신 `public/js/api.js`의 `api`를 씁니다.

## Spotify 로그인

설치하는 앱에는 비밀 키를 넣을 수 없어서 PKCE로 로그인합니다. 로그인은 앱 안이 아니라 기기의 브라우저에서 합니다. Spotify는 `http://127.0.0.1:43117/callback`으로 돌아오고, 앱이 그 순간 기기 안에서만 이 주소를 엽니다. 등록할 Redirect URI가 모든 앱에서 같습니다. `musicability://` 같은 앱 전용 주소를 쓰지 않은 이유는 2025년 이후 만든 Spotify 앱에서 거절된다는 보고가 있어서입니다.

Client ID는 비밀이 아닙니다. `apps/config.json`의 `spotifyClientId`에 넣고 빌드하면 사용자가 입력하지 않아도 됩니다. 다만 Spotify의 개발 모드는 로그인할 수 있는 사람 수가 제한되어 있어서, 여러 사람에게 나눠 주려면 등급을 확인해야 합니다. 토큰은 메모리에만 두므로 앱을 완전히 닫으면 다시 로그인합니다.

## 만들기

`.github/workflows/apps.yml`이 `main`에 올라온 변경으로 네 가지를 모두 만들고, 만든 앱을 한 번씩 실제로 켜서 데모 점수가 나오는지 확인합니다. GitHub의 Actions 탭에서 직접 실행할 수도 있습니다. 결과 파일은 실행 화면 아래 Artifacts에 있습니다.

직접 만들 때는 README의 "설치하는 앱" 표를 따릅니다. 화면이나 서버 코드를 고친 뒤 iOS를 만들 때는 `npm run build:mobile`을 다시 실행해야 합니다(Android는 자동).

## 배포 전에 필요한 것

지금 만들어지는 파일은 서명이 없는 시험용입니다.

| 종류 | 지금 상태 | 정식 배포에 필요한 것 |
| --- | --- | --- |
| Windows | 설치할 때 SmartScreen 경고가 나옴 | 코드 서명 인증서 |
| macOS | 처음 열 때 막히며 시스템 설정의 개인정보 보호 및 보안에서 허용해야 함 | Apple Developer Program, 공증 |
| Linux | AppImage를 바로 실행 | 없음 |
| Android | 디버그 APK. 빌드마다 서명이 달라서 새 버전을 깔려면 이전 것을 지워야 함 | 고정 서명 키, 스토어에 올리려면 Google Play 개발자 등록 |
| iOS | 시뮬레이터에서만 확인. 아이폰에는 Mac의 Xcode로 직접 설치 | Apple Developer Program, App Store 심사 |

스토어에 올리기 전에 개인정보 처리방침 주소와 Spotify, MusicBrainz의 이용 조건도 다시 확인해야 합니다.

버전을 올릴 때 고칠 곳: `apps/desktop/package.json`, `apps/android/app/build.gradle`(`versionCode`, `versionName`), `apps/ios/MusicAbility.xcodeproj/project.pbxproj`(`MARKETING_VERSION`, `CURRENT_PROJECT_VERSION`).

import { api } from "./api.js";

const params = new URLSearchParams(window.location.search);

setupProviders();
powerOnPreview();

if (params.has("auth")) {
  showNotice(params.get("auth") === "failed"
    ? "Spotify 로그인이 끝나지 않았어요. 다시 눌러서 로그인해 주세요."
    : "Spotify가 로그인을 확인해 주지 않았어요. 잠시 뒤에 다시 시도해 주세요.");
}

function showNotice(text) {
  const notice = document.querySelector("#provider-notice");
  notice.hidden = false;
  notice.textContent = text;
}

async function setupProviders() {
  const appleButton = document.querySelector("#apple-login");
  const youtubeButton = document.querySelector("#youtube-login");
  if (!appleButton || !youtubeButton) return;

  youtubeButton.addEventListener("click", () => {
    showNotice("YouTube Music은 청취 기록을 가져오는 공식 API가 없어서 아직 연결할 수 없어요. 플레이리스트와 내보내기 파일로 분석하는 기능을 준비하고 있어요.");
  });

  const response = await api("/api/status");
  const status = await response.json();
  if (status.app) {
    setupInstalledApp(status);
    appleButton.addEventListener("click", () => {
      showNotice("설치한 앱에서는 아직 Apple Music을 연결할 수 없어요. Spotify로 분석하거나 예시 결과를 볼 수 있어요.");
    });
    return;
  }
  if (params.get("missingSpotify") === "1") {
    showNotice("서버에 Spotify 앱 키가 아직 없어요. .env에 키를 넣기 전까지는 예시 결과로 둘러볼 수 있어요.");
  }
  if (!status.appleConfigured || !window.MusicKit) {
    appleButton.addEventListener("click", () => {
      showNotice("Apple Music으로 분석하려면 서버에 MusicKit 개발자 토큰을 설정해야 해요.");
    });
    return;
  }

  await window.MusicKit.configure({ developerToken: status.appleDeveloperToken });
  const music = window.MusicKit.getInstance();
  appleButton.addEventListener("click", async () => {
    try {
      const musicUserToken = await music.authorize();
      sessionStorage.setItem("appleMusicUserToken", musicUserToken);
      window.location.href = "/dashboard.html?provider=apple";
    } catch (error) {
      showNotice("Apple Music 로그인이 끝나지 않았어요. 다시 눌러서 로그인을 완료해 주세요.");
      console.error(error);
    }
  });
}

// Installed apps have no .env: the Spotify client ID is typed in here once.
function setupInstalledApp(status) {
  const setup = document.querySelector("#spotify-setup");
  const openButton = document.querySelector("#spotify-setup-open");
  const input = document.querySelector("#spotify-client-id");
  const message = document.querySelector("#spotify-setup-message");
  let configured = status.spotifyConfigured;
  const open = () => {
    setup.hidden = false;
    input.focus();
    setup.scrollIntoView({ block: "nearest" });
  };

  document.querySelector("#spotify-redirect-uri").textContent = status.spotifyRedirectUri;
  openButton.hidden = false;
  openButton.addEventListener("click", open);
  document.querySelector("#spotify-login").addEventListener("click", (event) => {
    if (configured) return;
    event.preventDefault();
    open();
  });
  if (params.get("missingSpotify") === "1") open();

  setup.addEventListener("submit", async (event) => {
    event.preventDefault();
    const response = await api("/api/app/spotify-client", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: input.value })
    });
    configured = configured || response.ok;
    message.textContent = response.ok
      ? "저장했어요. 이제 위에서 Spotify로 분석하기를 눌러 주세요."
      : "Client ID는 영문 a~f와 숫자로 된 32자리예요. Spotify 개발자 화면에서 다시 복사해 주세요.";
  });
}

function powerOnPreview() {
  const mixer = document.querySelector("#preview-mixer");
  if (!mixer) return;
  mixer.classList.add("is-off");
  requestAnimationFrame(() => requestAnimationFrame(() => mixer.classList.remove("is-off")));
}

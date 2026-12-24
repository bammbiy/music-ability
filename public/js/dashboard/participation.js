// Taking part (consent) and feedback on the result.

import { api, postJson } from "../api.js";

const SEND_FAILED = "평가를 보내지 못했어요. 잠시 뒤 다시 보내 주세요.";

// onConsent runs once the server has saved the consent.
export function bindParticipation(onConsent) {
  const status = document.querySelector("#feedback-status");

  document.querySelector("#consent-button").addEventListener("click", async () => {
    const response = await api("/api/consent", { method: "POST" });
    if (!response.ok) {
      status.textContent = "Spotify나 Apple Music으로 로그인한 뒤에 참여할 수 있어요.";
      return;
    }
    showConsented();
    onConsent();
    status.textContent = "참여했어요. 다음 분석부터 점수와 장르 비중을 저장해요.";
  });

  document.querySelector("#feedback-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    status.textContent = await sendFeedback(new FormData(event.target));
  });
}

export function showConsented() {
  const button = document.querySelector("#consent-button");
  button.textContent = "참여 중";
  button.disabled = true;
}

// In an installed app nothing goes to a Music Ability server.
export async function explainLocalStorage() {
  const status = await (await api("/api/status")).json();
  if (status.app) {
    document.querySelector("#consent-note").textContent = "참여하면 점수, 장르 비중, 앨범 평가를 이 기기에만 저장해요. 이메일, 이름, 청취 목록은 저장하지 않아요.";
  }
}

// Returns the message to show.
async function sendFeedback(form) {
  const send = (targetType, targetId, rating) => postJson("/api/feedback", { targetType, targetId, rating: Number(rating) });
  try {
    const responses = [await send("analysis", "analysis-v1", form.get("rating"))];
    // How the score feels is used to tune the score weights later.
    if (form.get("scoreFeel")) responses.push(await send("score", "score-v1", form.get("scoreFeel")));
    if (responses.every((response) => response.ok)) return "평가를 보냈어요. 고마워요.";
    if (responses.some((response) => response.status === 403)) return "평가를 보내려면 먼저 참여하기를 눌러 주세요.";
    return SEND_FAILED;
  } catch {
    return SEND_FAILED;
  }
}

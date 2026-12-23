export interface AssistantHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export interface GeminiContentPart {
  role: "user" | "model";
  parts: { text: string }[];
}

/**
 * Menyusun array `contents` yang 100% mematuhi spesifikasi Gemini generateContent:
 * 1. Selalu diawali oleh turn `user` (membuang pesan sapaan/model di awal).
 * 2. Tidak pernah menggandakan pertanyaan terakhir jika sudah ada di ujung history.
 * 3. Peran `user` dan `model` selalu berselang-seling ketat (menggabungkan peran berurutan).
 */
export function buildGeminiContents(
  history: AssistantHistoryItem[],
  question: string
): GeminiContentPart[] {
  const cleanQuestion = question.trim().slice(0, 1500);
  const rawTurns: { role: "user" | "model"; text: string }[] = [];

  for (const item of history.slice(-8)) {
    const text = (item?.content ?? "").trim().slice(0, 1500);
    if (!text) continue;
    rawTurns.push({
      role: item.role === "assistant" ? "model" : "user",
      text,
    });
  }

  // Cegah duplikasi jika client mengirim pertanyaan terbaru di akhir history
  const lastTurn = rawTurns[rawTurns.length - 1];
  if (lastTurn && lastTurn.role === "user" && lastTurn.text === cleanQuestion) {
    rawTurns.pop();
  }

  if (cleanQuestion) {
    rawTurns.push({ role: "user", text: cleanQuestion });
  }

  // Buang semua turn `model` di awal (misalnya pesan welcome asisten)
  while (rawTurns.length > 0 && rawTurns[0].role !== "user") {
    rawTurns.shift();
  }

  // Gabungkan pesan berurutan dengan peran yang sama agar selalu selang-seling user/model
  const normalized: GeminiContentPart[] = [];
  for (const turn of rawTurns) {
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${turn.text}`.slice(0, 3000);
    } else {
      normalized.push({ role: turn.role, parts: [{ text: turn.text }] });
    }
  }

  if (normalized.length === 0) {
    return [{ role: "user", parts: [{ text: cleanQuestion || "Lakukan audit kesehatan data usaha saya" }] }];
  }

  return normalized;
}

// index.html의 tokens()/classifyClause()와 동일한 로직.
// 유니그램+바이그램 특징 + 온도 스케일링(model.temperature)으로 과신 완화.
import { CLAUSE_CLASSIFIER_MODEL as model } from "./clauseModel.js";

function tokens(text) {
  const cleaned = text.replace(/[\s.,!?~:：;()"'0-9]/g, "");
  const grams = [];
  for (let i = 0; i < cleaned.length; i++) {
    grams.push(cleaned[i]); // 1글자
    if (i < cleaned.length - 1) grams.push(cleaned.slice(i, i + 2)); // 2글자
  }
  return grams;
}

export function classifyClause(text) {
  const grams = tokens(text);
  const scores = {};
  for (const label of [0, 1]) {
    let score = Math.log(model.priors[label]);
    const unseen = Math.log(1 / (model.classTotalWords[label] + model.vocabSize));
    for (const g of grams) {
      const v = model.logLikelihood[label][g];
      score += v !== undefined ? v : unseen;
    }
    scores[label] = score;
  }
  const T = model.temperature || 1; // 과신 완화용 온도
  return 1 / (1 + Math.exp((scores[0] - scores[1]) / T));
}

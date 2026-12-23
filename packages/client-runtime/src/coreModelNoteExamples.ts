const examples = [
  {
    id: "code",
    zh: {
      label: "代码与推理",
      note: "要推导出答案、判断对错或交付代码。数学计算、逻辑推理、编程调试、架构、算法与实验分析。",
    },
    en: {
      label: "Code and reasoning",
      note: "Solve problems, verify answers or deliver working code. Handle math, logic, programming, debugging, software architecture, algorithms and experiment analysis.",
    },
  },
  {
    id: "research",
    zh: {
      label: "检索与整理",
      note: "要查明事实或整理已有数据。知识问答、资料检索、核对来源、按原文提取字段、分类和格式转换。",
    },
    en: {
      label: "Research and data",
      note: "Find facts or organize existing data. Answer factual questions, research and check sources, extract fields, classify records and convert formats.",
    },
  },
  {
    id: "writing",
    zh: {
      label: "写作与翻译",
      note: "要交付一篇文字或修改文字。中英文写作、翻译、润色改写、摘要、故事、邮件和审稿回复。保留原意和数字。",
    },
    en: {
      label: "Writing and translation",
      note: "Write or revise text. Translate, edit, summarize and draft stories, emails and responses to reviewers. Preserve meaning and numbers.",
    },
  },
];

export function modelNoteExamples(locale: string, saved: string, draft: string) {
  const language = locale === "zh-CN" ? "zh" : "en";
  if (draft.trim() && draft !== saved && !examples.some((item) => item[language].note === draft))
    return [];
  return examples.map((item) => ({ id: item.id, ...item[language] }));
}

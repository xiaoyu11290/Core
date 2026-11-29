export function projectMainTitle(projectName: string) {
  return projectName ? projectName + "-Core" : "Core";
}

export function isDefaultProjectMainTitle(title: string) {
  return (
    title === "项目主会话" ||
    title === "项目主对话" ||
    /^项目主对话 · .+ \[[0-9a-f]{8}\]$/iu.test(title)
  );
}

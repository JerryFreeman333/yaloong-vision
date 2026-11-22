// Tag renderer construction separately from a missing mesh, texture or layout.
export function createRenderer(Renderer, options) {
  try {
    return new Renderer(options);
  } catch (cause) {
    throw Object.assign(new Error('WebGL 2 初始化失败', {cause}), {code:'webgl'});
  }
}

export function failureMessage(error) {
  if (error?.code === 'webgl') {
    return 'WebGL 2 三维视图未能启动。在校方指定的 Edge 或 Chrome 设置中搜索“图形加速”，开启后重启浏览器，再用同一地址进入。设置受管时请联系机房教师。';
  }
  return '模型或课程数据未能载入。请重试。若仍无法载入，请联系教师检查本地课件是否完整。';
}

export function locateCanvasPoint(point, {shared = true} = {}) {
  const {x, y} = point;
  const origin = {x, y};
  const style = CONFIG.Canvas.pings.types.PULSE;
  if (game.release?.build >= 371 && canvas.controls?.handlePing) {
    const ping = {scene: canvas.scene.id, style, zoom: canvas.stage.scale.x};
    // A locator moves this user's camera. Other clients only receive the pulse.
    if (shared) game.user.broadcastActivity({cursor: origin, ping: {...ping, pull: false}});
    return canvas.controls.handlePing(game.user, origin, {...ping, pull: true, constrainPan: "scene"});
  }
  return Promise.all([
    canvas.animatePan(origin),
    shared ? canvas.ping(origin, {pull: false, style}) : canvas.controls?.drawPing?.(origin, {style, user: game.user})
  ]);
}

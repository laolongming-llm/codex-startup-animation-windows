import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installRenderer } from './renderer.mjs';
import { playOpeningMovie } from './opening-movie.mjs';
import { installConditionalRules, localizeCaptionInset } from './window-sizing.mjs';

export async function buildInjection(root, { openSettings = false } = {}) {
  const text = (name) => readFile(join(root, name), 'utf8');
  const asset = async (name, mime) =>
    'data:' + mime + ';base64,' + (await readFile(join(root, 'assets', name))).toString('base64');
  const [
    markup,
    css,
    skin,
    settings,
    contours,
    animation,
    rules,
    avatar,
    poster,
    artwork,
    movie,
    wallpaperMovie,
  ] = await Promise.all([
    text('index.html'),
    text('style.css'),
    text('extension/wallpaper.css'),
    text('image-settings.js'),
    text('assets/contours.js'),
    text('animation.js'),
    text('extension/responsive-rules.json'),
    asset('avatar.jpg', 'image/jpeg'),
    asset('artwork.jpg', 'image/jpeg'),
    asset('artwork.webp', 'image/webp'),
    openSettings ? '' : asset('startup.mp4', 'video/mp4'),
    asset('wallpaper.mp4', 'video/mp4'),
  ]);
  const html = markup
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<html[^>]*>|<\/html>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*>|<meta\b[^>]*http-equiv[^>]*>/gi, '')
    .replace(/src="assets\/[^"]*"/g, 'src=""');
  const payload = {
    openSettings,
    movie,
    wallpaperMovie,
    html,
    css,
    skin,
    assets: { avatar, poster, artwork },
    responsiveRules: JSON.parse(rules),
  };

  // Bind changes and animation callbacks to the iframe's lifetime.
  const mount = `function(window,settingsOnly=false){
    const {document,location,performance,indexedDB,Image,Path2D,URL}=window;
    const module=undefined;
    const requestAnimationFrame=window.requestAnimationFrame.bind(window);
    const cancelAnimationFrame=window.cancelAnimationFrame.bind(window);
    if(!window.imageSettings){${settings}}
    if(settingsOnly)return window.imageSettings.load();
    ${contours}
    ${animation}
  }`;
  const helpers = [playOpeningMovie, installConditionalRules, localizeCaptionInset]
    .map((fn) => fn.toString())
    .join(',\n');
  return `(${installRenderer.toString()})(${JSON.stringify(payload)},${mount},${helpers})`;
}

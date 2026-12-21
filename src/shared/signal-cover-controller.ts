import { createBrandSignalPicker, BRAND_ROTATION_INTERVAL_MS, BRAND_ROTATION_TRANSITION_MS } from './brand-rotation';

/** Original once-per-session Depth-0 cover. No data requests or React boot. */
export function connectSignalCover(cover: HTMLElement | null): () => void {
  if (!cover) return () => {};
  const active=document.querySelector('body > [data-signal-cover]');
  if ((active && active!==cover) || !/^(?:#\/?)?$/.test(location.hash)) {cover.remove();return ()=>{};}
  let seen=false;
  try { seen=sessionStorage.getItem('ca-cover-seen')==='1'; } catch { /* Entry stays usable without storage. */ }
  // Preserve the historical returning-session and automation behavior.
  if (seen || navigator.webdriver) { cover.remove(); return () => {}; }
  const root=document.getElementById('root');
  const wasInert=root?.inert || false;
  const overflow=document.body.style.overflow;
  const enter=cover.querySelector<HTMLButtonElement>('[data-signal-cover-enter]');
  const word=cover.querySelector<HTMLElement>('[data-signal-cover-word]');
  const pick=createBrandSignalPicker();
  if(word) word.textContent=pick().label;
  document.body.appendChild(cover);
  cover.hidden=false;
  if(root) root.inert=true;
  document.body.style.overflow='hidden';
  (enter || cover).focus({preventScroll:true});
  const media=matchMedia('(prefers-reduced-motion: reduce)');
  let interval=0,transition=0,exit=0,closed=false,released=false;
  function stopRotation(){clearInterval(interval);clearTimeout(transition);}
  function motion(){
    stopRotation();
    if(media.matches || !word) {word?.classList.remove('signal-cover__brand-word--exit','signal-cover__brand-word--enter');return;}
    interval=window.setInterval(()=>{
      word.classList.remove('signal-cover__brand-word--enter');
      word.classList.add('signal-cover__brand-word--exit');
      transition=window.setTimeout(()=>{
        word.textContent=pick().label;
        word.classList.remove('signal-cover__brand-word--exit');
        void word.offsetWidth;
        word.classList.add('signal-cover__brand-word--enter');
      },BRAND_ROTATION_TRANSITION_MS/2);
    },BRAND_ROTATION_INTERVAL_MS);
  }
  function release(){
    if(released)return;released=true;
    stopRotation();clearTimeout(exit);
    window.removeEventListener('keydown',key,true);
    window.removeEventListener('hashchange',leave);
    window.removeEventListener('popstate',leave);
    media.removeEventListener('change',motion);
    enter?.removeEventListener('click',dismiss);
    if(root) root.inert=wasInert;
    document.body.style.overflow=overflow;
  }
  function leave(){if(!/^(?:#\/?)?$/.test(location.hash)) cleanup();}
  function cleanup(){closed=true;release();cover?.remove();}
  function dismiss(){
    if(closed)return;closed=true;
    try {sessionStorage.setItem('ca-cover-seen','1');} catch { /* Dismiss regardless. */ }
    release();
    if(media.matches)cover?.remove();
    else {cover?.classList.add('signal-cover--exiting');exit=window.setTimeout(()=>cover?.remove(),460);}
    const focusWorkspace = () => {
      document.querySelector<HTMLElement>('#workspace')?.focus({preventScroll:true});
    };
    focusWorkspace();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body || document.activeElement === document.documentElement) {
          focusWorkspace();
        }
      });
    }
  }
  function key(event:KeyboardEvent){
    if((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k'){event.preventDefault();event.stopImmediatePropagation();return;}
    if(event.key==='Enter'){event.preventDefault();dismiss();}
    else if(event.key==='Tab'){event.preventDefault();enter?.focus({preventScroll:true});}
  }
  motion();media.addEventListener('change',motion);
  enter?.addEventListener('click',dismiss);
  window.addEventListener('keydown',key,true);
  window.addEventListener('hashchange',leave);
  window.addEventListener('popstate',leave);
  return cleanup;
}

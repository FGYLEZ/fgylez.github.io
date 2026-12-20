/*! Qyin Liquid Glass 2.0.0 | Copyright (c) 2026 Qyin24 | MIT */
(function(q) {
  'use strict';
  q.register('button',m=>{
    const el=m.el;
    q.host(m,el);m.mark(el,'qg-button');
    const press=new q.Press(m.spring);
    const lens=q.lens(m);
    let block=false,held=false,stopTimer;
    const initial=['--qg-tx','--qg-ty','--qg-scale'].map(k=>[k,el.style.getPropertyValue(k),el.style.getPropertyPriority(k)]);
    const hadBare=el.classList.contains('qg-bare');
    const inside=e=>{
      const r=el.getBoundingClientRect();
      return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    };
    function suppress(){
      block=true;clearTimeout(stopTimer);stopTimer=setTimeout(()=>block=false,600);
    }
    function keyboardPulse(){press.touch(m.cfg.reduced);press.lift(true,m.cfg);m.wake()}
    m.pulse=keyboardPulse;
    q.gesture(m,el,{
      start(){
        block=held=false;
        press.touch(m.cfg.reduced);
      },
      move(e,p,dx,dy){press.move(dx,dy,el.getBoundingClientRect().width,m.cfg)},
      end(e,p){
        const tap=e&&inside(e)&&!p.drag&&!held;
        if(!tap)suppress();
        press.lift(!!tap,m.cfg);
      }
    });
    // Existing long-press handlers can indicate that their menu consumed this tap.
    m.consume=()=>{held=true;suppress()};
    m.on(el,'click',e=>{
      if(q.off(el)||(block&&e.detail)){
        e.preventDefault();e.stopImmediatePropagation();block=false;return;
      }
      if(!e.detail)keyboardPulse();
    },true);
    m.undo(()=>{clearTimeout(stopTimer);for(const [k,v,p] of initial)el.style.setProperty(k,v,p)});
    m.step=()=>press.step(m.cfg);
    m.pending=()=>press.wait;
    m.paint=()=>{
      const w=el.clientWidth,h=el.clientHeight, t=press.geometry(m.cfg,!!m.cfg.play);
      const dx=w*t.x,dy=w*t.y;
      el.style.setProperty('--qg-tx',dx+'px');el.style.setProperty('--qg-ty',dy+'px');el.style.setProperty('--qg-scale',t.mark);
      el.classList.toggle('qg-bare',m.cfg.appearance==='interaction');
      lens(w/2+dx,h/2+dy,w,h,t.sx,t.sy,press.p.x,t.x*4,t.y*4,t.pulse);
    };
    m.undo(()=>el.classList.toggle('qg-bare',hadBare));
  });
})(window.QyinGlass);

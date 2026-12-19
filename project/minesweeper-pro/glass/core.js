/*! Qyin Liquid Glass 2.0.0 | Copyright (c) 2026 Qyin24 | MIT */
(function(global) {
  'use strict';
  if (global.QyinGlass?.version === '2.0.0') return;
  const all = new Set(), byNode = new WeakMap();
  const media = s => global.matchMedia(s);
  const reduce = media('(prefers-reduced-motion: reduce)'), night = media('(prefers-color-scheme: dark)');
  const clamp = (v,a=0,b=1) => Math.min(b,Math.max(a,v));
  const node = x => typeof x==='string' ? document.querySelector(x) : x;
  const off = el => !!el.closest('[inert],[aria-disabled="true"]') || el.matches(':disabled');
  const defaults = {reflection:'soft', appearance:'persistent', quality:'auto', theme:'auto',
    thickness:1, refraction:1, frost:1, opacity:1, elasticity:1, follow:1, stretch:1, release:1};
  let settings = {};
  function resolve(type, options) {
    const cfg={...defaults}, layers=[settings,settings.components?.[type],options].filter(Boolean);
    const theme=options.theme || settings.components?.[type]?.theme || settings.theme || 'auto';
    const dark=theme==='auto'?night.matches:theme==='dark';
    // An undefined override resumes inheritance, including the active theme.
    for(const layer of layers) {
      for(const src of [layer,layer[dark?'dark':'light']]) {
        if(src)for(const key of Object.keys(src))
          if(key!=='__proto__' && src[key]!==undefined)cfg[key]=src[key];
      }
    }
    for (const k of ['thickness','refraction','frost','opacity','elasticity','follow','stretch','release'])
      cfg[k]=Number.isFinite(+cfg[k]) ? clamp(+cfg[k],k==='release'||k==='follow'?.35:0,2) : 1;
    cfg.reduced=reduce.matches || !!cfg.reduceMotion;
    return cfg;
  }

  class Spring {
    constructor(x=0,k=28,z=.78){this.reset(x);this.tune(k,z)}
    reset(x){this.x=this.t=x;this.v=0}
    tune(k,z){this.k=k;this.z=z}
    step(dt){
      this.v+=dt*((this.t-this.x)*this.k*this.k-2*this.k*this.z*this.v);
      this.x+=this.v*dt;
    }
    settle(){
      if(Math.abs(this.t-this.x)+Math.abs(this.v)*.02<.00065){this.reset(this.t);return false}
      return true;
    }
  }
  class Press {
    constructor(make) {
      this.p=make();this.x=make(0,37);this.y=make(0,37);this.wave=make(0,32,.325);
    }
    touch(reduced) {
      this.wait=false;this.p.tune(28,.78);this.p.t=1;
      if(!reduced)this.wave.v=clamp(this.wave.v+46,23,48);
    }
    move(dx,dy,width,cfg){
      for(const [a,d] of [[this.x,dx],[this.y,dy]]){
        a.tune(37*cfg.follow,.78);
        a.t=cfg.reduced?0:.19*Math.tanh(2.4*d/Math.max(1,width));
      }
    }
    lift(tap,cfg){
      this.wait=tap&&!cfg.reduced;
      if(!this.wait){this.p.tune(28/cfg.release,.78);this.p.t=0}
      this.x.t=this.y.t=0;
    }
    step(cfg){
      if(this.wait&&(this.p.x>=.71||cfg.reduced)){
        this.wait=false;this.p.t=0;this.p.tune(20/cfg.release,.59);
        this.wave.v=Math.max(-41,this.wave.v-19);
      }
    }
    geometry(cfg,play=false){
      const a=cfg.reduced?0:this.p.x,x=this.x.x,y=this.y.x;
      const pulse=cfg.reduced?0:clamp(this.wave.x,-.95,.99)*(1-clamp(Math.hypot(x,y)*8));
      const e=(play?.063:.078)*pulse*cfg.elasticity;
      return {a,x,y,pulse,sx:1+.105*a+(.44*Math.abs(x)-.16*Math.abs(y))*cfg.stretch+e,
        sy:1+.105*a+(.44*Math.abs(y)-.16*Math.abs(x))*cfg.stretch-e,mark:1+.058*a-.013*pulse};
    }
  }

  // Only running instances schedule frames. Idle lenses redraw on explicit background changes.
  const redraw=()=>{for(const entry of all)entry.refresh()};
  // Use one frame timestamp for neighboring controls, including re-grabs during release.
  const ticks=new Set();
  let raf=0,previous=null,attached=false,scrollRaf=0;
  // 所有组件共用一台尺寸观察器：组件多时，一台观察器 + 一批次刷新
  // 比每个实例各建 ResizeObserver 更省内存，也减少布局抖动引发的重复回调。
  const observed=new Map();
  let hostObserver=null,hostTimer=0;
  const hostPending=new Set();
  function observeHost(el,entry){
    if(!global.ResizeObserver)return function(){};
    if(!hostObserver)hostObserver=new ResizeObserver(function(entries){
      for(const e of entries){
        const owner=observed.get(e.target);
        if(owner)hostPending.add(owner);
      }
      if(!hostPending.size)return;
      clearTimeout(hostTimer);
      hostTimer=setTimeout(function(){
        const batch=Array.from(hostPending);hostPending.clear();
        for(const owner of batch)owner.refresh();
      },0);
    });
    observed.set(el,entry);hostObserver.observe(el);
    return function(){
      observed.delete(el);hostPending.delete(entry);
      if(!hostObserver)return;
      hostObserver.unobserve(el);
      if(!observed.size){hostObserver.disconnect();hostObserver=null;clearTimeout(hostTimer);hostTimer=0}
    };
  }
  function request(fn){
    ticks.add(fn);
    if(!raf)raf=requestAnimationFrame(run);
  }
  function run(time){
    raf=0;
    const dt=previous===null?.01:clamp((time-previous)*.001,0,.04);
    previous=time;
    const batch=Array.from(ticks);ticks.clear();
    for(const tick of batch)tick(dt);
    if(!ticks.size)previous=null;
  }
  let signal,mediaSize;
  function watch(enabled) {
    if(enabled===attached)return;
    attached=enabled;
    // Some embedded engines update CSS without firing a MediaQueryList change.
    // A single hidden size signal tracks both media queries without idle polling.
    if(enabled && global.ResizeObserver && document.body){
      signal=document.createElement('span');
      signal.className='qg-media-signal';
      signal.setAttribute('aria-hidden','true');
      document.body.append(signal);
      let dark=night.matches,quiet=reduce.matches,mediaTimer=0;
      mediaSize=new ResizeObserver(()=>{
        // 观察回调里同步重绘会在框架层报 ResizeObserver loop，延迟到宏任务即可避开
        clearTimeout(mediaTimer);
        mediaTimer=setTimeout(()=>{
          if(dark===night.matches && quiet===reduce.matches)return;
          dark=night.matches;quiet=reduce.matches;redraw();
        },0);
      });
      watch.clearMediaTimer=()=>clearTimeout(mediaTimer);
      mediaSize.observe(signal);
    }else if(!enabled){
      watch.clearMediaTimer?.();
      watch.clearScroll?.();
      mediaSize?.disconnect();signal?.remove();mediaSize=signal=null;
    }
    for(const [target,type] of [[global,'resize'],[global,'pageshow'],[document,'visibilitychange'],[night,'change'],[reduce,'change']])
      target[enabled?'addEventListener':'removeEventListener'](type,redraw,true);
    // 滚动节流：滚动期间不逐帧重算玻璃（视觉保持静止，避免闪屏与卡顿），
    // 仅在滚动停止后统一刷新一次可见实例来校正位置。
    let scrollEnd=0;
    const onScroll=()=>{
      clearTimeout(scrollEnd);
      scrollEnd=setTimeout(()=>{
        // 只在视口内的实例刷新，避免全盘重算
        for(const entry of all){
          const host=entry.host||entry.el;
          if(!host||!host.isConnected)continue;
          const r=host.getBoundingClientRect();
          if(r.bottom<-64||r.top>(global.innerHeight||0)+64||r.right<-64||r.left>(global.innerWidth||0)+64)continue;
          entry.refresh();
        }
      },140);
    };
    const scrollOpts={capture:true,passive:true};
    if(enabled)document.addEventListener('scroll',onScroll,scrollOpts);
    else document.removeEventListener('scroll',onScroll,scrollOpts);
    watch.clearScroll=()=>{ clearTimeout(scrollEnd); if(scrollRaf){cancelAnimationFrame(scrollRaf);scrollRaf=0} };
  }
  const q={version:'2.0.0', Spring,Press,clamp,off,
    configure(options={}){settings={...settings,...options};redraw()},
    get:target=>byNode.get(node(target)), refresh:redraw,
    destroy(){for(const entry of [...all])entry.destroy()},
    register(type,mount) {
      q[type]=(target,options={})=>{
        const el=node(target);
        if(!el)throw Error('Qyin '+type+' target not found');
        const active=byNode.get(el);
        if(active&&active.type===type){active.update(options);return active}
        active?.destroy();
        let local={...options}, dead=false, needs=true;
        const undo=[], springs=[];
        function frame(dt){
          if(dead)return;
          // 滚动期间冻结玻璃动画：镜片保持当前视觉不动，既不闪屏也不消耗动画帧 CPU。
          // 滚动停止后 bindScrollPerf 移除类，下一次刷新会恢复动画。
          if(document.documentElement.classList.contains('qg-scrolling'))return;
          if(needs){
            needs=false;m.cfg=resolve(type,local);
            if(m.cfg.darkInk==null){
              const rgb=getComputedStyle(m.host||el).color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
              m.cfg.darkInk=!!rgb&&(.213*rgb[1]+.715*rgb[2]+.072*rgb[3])<128;
            }
            m.measure?.();
          }
          let moving=false;
          if(m.cfg.reduced){
            m.step?.(0);for(const s of springs)s.reset(s.t);
          } else {
            // 限制子步数：掉帧时 dt 变大，若不设上限每个实例每帧要跑 10 次迭代，
            // 多实例叠加会进一步拖慢帧率形成恶性循环。上限 4 步观感几乎不变。
            const n=Math.min(4,Math.max(1,Math.ceil(dt*240)));
            for(let j=0;j<n;j++){m.step?.(dt/n);for(const s of springs)s.step(dt/n)}
            for(const s of springs)if(s.settle())moving=true;
          }
          m.paint?.();
          if(moving||m.pending?.())m.wake();
        }
        const m={
          el,type,cfg:resolve(type,local), undo(fn){undo.push(fn)},
          spring(...v){const s=new Spring(...v);springs.push(s);return s},
          on(target,event,fn,opts){target.addEventListener(event,fn,opts);undo.push(()=>target.removeEventListener(event,fn,opts))},
          mark(target,name){if(!target.classList.contains(name)){target.classList.add(name);undo.push(()=>target.classList.remove(name))}},
          wake(){if(!dead)request(frame)},
          refresh(){needs=true;m.wake()},
          update(change){local={...local,...change};m.cfg=resolve(type,local);m.refresh()},
          destroy(){
            if(dead)return;
            dead=true;ticks.delete(frame);
            if(!ticks.size&&raf){cancelAnimationFrame(raf);previous=null;raf=0}
            for(const fn of undo.reverse())fn();
            all.delete(m);byNode.delete(el);
            if(!all.size){watch(false);q.optics?.dispose()}
          }
        };
        try {
          mount(m);
          // 观察回调里同步刷新会触发 ResizeObserver loop；共享观察器统一用宏任务合并同一批变化。
          m.undo(observeHost(m.host||el,m));
          byNode.set(el,m);all.add(m);watch(true);m.refresh();
          return m;
        } catch(e){m.destroy();throw e}
      };
    },
    host(m,el){
      m.host=el;m.mark(el,'qg-host');
      if(getComputedStyle(el).position==='static')m.mark(el,'qg-relative');
    },
    layer(m,name,host=m.host) {
      const layer=document.createElement('span');
      layer.className=name;layer.setAttribute('aria-hidden','true');
      host.append(layer);m.undo(()=>layer.remove());return layer;
    },
    lens(m,kind='button'){
      const el=q.layer(m,'qg-lens qg-'+kind);
      // 背景采样画布按需创建：默认 light 质量下不采样，省掉每个镜片一张 canvas。
      let surface=null;
      return (cx,cy,w,h,sx,sy,pressure,lx=0,ly=0,pulse=0,overlay=null)=>{
        const cfg=m.cfg, a=clamp(pressure), interactive=cfg.appearance==='interaction';
        const visible=interactive?a:1, style=el.style;
        style.opacity=String(visible);
        if(visible<=0||w<1||h<1){style.opacity='0';return;}
        if(cfg.reduced){lx=0;ly=0;pulse=0}
        style.width=w+'px';style.height=h+'px';
        style.transform='translate3d('+(cx-w/2)+'px,'+(cy-h/2)+'px,0) scale('+sx+','+sy+')';
        const strength=({crystal:1,soft:.56,subtle:.29})[cfg.reflection]??.56;
        for(const [k,v] of Object.entries({shine:strength,mask:cfg.opacity,blur:(kind==='thumb'?3:8)*cfg.frost+'px',
            heat:(cfg.reduced?0:a*strength),hotx:(50+42*lx)+'%',hoty:(50+42*ly)+'%',angle:(145+30*(lx-ly))+'deg'}))
          style.setProperty('--qg-'+k,v);
        let painted=false;
        if(q.optics&&cfg.quality!=='light'&&cfg.backdrop){
          if(!surface){surface=document.createElement('canvas');surface.className='qg-optics';el.append(surface)}
          const rect=el.getBoundingClientRect();
          painted=q.optics.draw(surface,rect,{w,h,sx,sy,kind,a,lx,ly,pulse,cfg,overlay});
        }
        el.classList.toggle('qg-rendered',painted);
      };
    },
    // One pointer owns a gesture. Release capture before invoking host code.
    gesture(m,el,hooks){
      let point=null;
      const finish=e=>{
        if(!point||(e?.pointerId!=null&&point.id!==e.pointerId))return;
        const p=point;point=null;
        if(el.hasPointerCapture?.(p.id))el.releasePointerCapture(p.id);
        hooks.end(e?.type==='pointerup'&&!off(m.el)?e:null,p);m.wake();
      };
      const cancel=()=>finish(null);
      m.cancel=cancel;
      m.on(el,'pointerdown',e=>{
        if(point||off(m.el)||!e.isPrimary||e.button!==0)return;
        const p={id:e.pointerId,x:e.clientX,y:e.clientY,drag:false};
        if(hooks.start(e,p)===false)return;
        point=p;
        if(!hooks.native)try{el.setPointerCapture(e.pointerId)}catch{}
        m.wake();
      });
      m.on(el,'pointermove',e=>{
        const p=point;if(!p||p.id!==e.pointerId)return;
        const dx=e.clientX-p.x,dy=e.clientY-p.y;
        p.drag ||= Math.hypot(dx,dy)>7;
        if(off(m.el)){cancel();return}
        hooks.move(e,p,dx,dy);m.wake();
      });
      for(const event of ['pointerup','pointercancel'])m.on(window,event,finish,true);
      m.on(el,'lostpointercapture',finish);m.on(window,'blur',cancel);
      m.on(document,'keydown',e=>{if(e.key==='Escape')cancel()});
      m.undo(cancel);
    }
  };
  global.QyinGlass=q;
})(window);

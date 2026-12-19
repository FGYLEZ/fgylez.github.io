/*! Qyin Liquid Glass 2.0.0 | Copyright (c) 2026 Qyin24 | MIT */
(function(q){
  'use strict';
  q.register('tabs',m=>{
    const el=m.el;
    q.host(m,el);m.mark(el,'qg-tabs');
    const base=q.lens(m,'base'),pill=q.lens(m,'pill');
    const pos=m.spring(0,39,.86),press=m.spring(),speed=m.spring(0,41,.9),width=m.spring(0,39,.86);
    const ink=q.layer(m,'qg-ink');
    ink.inert=true;
    let items=[],available=[],chosen=null,rect,origin,stride,hold=null,first=true,suppressed=false;
    const selector=()=>m.cfg.items||'[data-qg-tab],[role="tab"]';
    function getActual(){
      const index=m.cfg.getSelected?.();
      if(Number.isInteger(index))return items[index];
      return items.find(i=>i.node.matches('[aria-selected="true"],[aria-current]:not([aria-current="false"])'));
    }
    const u=e=>(e.clientX-rect.left-origin)/stride;
    function closest(x,prefer){
      let next=available[0];
      for(const it of available){
        const d=Math.abs(x-it.x),last=Math.abs(x-next.x);
        if(d<last-.00001||(Math.abs(d-last)<.00001&&prefer&&Math.abs(prefer.x-it.x)<Math.abs(prefer.x-next.x)))next=it;
      }
      return next;
    }
    function setTarget(it,immediate=false){
      if(!it)return;
      pos.t=it.x;width.t=it.w;
      if(immediate){pos.reset(it.x);width.reset(it.w)}
      m.wake();
    }
    function select(it,notify){
      if(!it||q.off(it.node))return;
      const changed=chosen?.node!==it.node;
      chosen=it;
      if(notify&&changed){
        if(m.cfg.onSelect)m.cfg.onSelect(it.index,it.node);
        else it.node.click();
      }
      chosen=getActual()||it;
      if(!hold)setTarget(chosen);
    }
    m.sync=()=>{if(!hold)select(getActual()||items[chosen?.index]||available[0],false)};
    m.select=i=>{select(items[i],false)};
    const children=()=>Array.from(el.querySelectorAll(selector())).filter(n=>!ink.contains(n)&&!n.closest('[data-qg-action]'));
    function updateInk(){
      ink.replaceChildren();
      if(m.cfg.highlight===false)return;
      for(const it of items){
        const mark=document.createElement('span');
        mark.className='qg-ink-item';
        const src=it.node,css=getComputedStyle(src);
        for(const k of ['font','fontSize','fontWeight','fontFamily','lineHeight','letterSpacing',
            'textAlign','textIndent','textTransform','whiteSpace','alignItems','justifyContent','flexDirection',
            'gap','padding','boxSizing','fontVariantNumeric','fontFeatureSettings','wordSpacing','direction'])
          mark.style[k]=css[k];
        // Browser buttons center their anonymous label without a flex declaration.
        // Reproduce that alignment when painting the clipped accent on a plain span.
        if(!css.display.includes('flex')){
          mark.style.alignItems='center';
          mark.style.justifyContent=css.textAlign==='center'?'center':
            ['end','right'].includes(css.textAlign)?'flex-end':'flex-start';
        }
        mark.style.left=it.cx-it.w/2+'px';mark.style.top=it.top+'px';
        mark.style.width=it.w+'px';mark.style.height=it.h+'px';
        // Visual fragments only: no duplicate button, accessible name, id, link or live handler.
        for(const child of src.childNodes){
          if(child.nodeType===3){mark.append(child.cloneNode());continue}
          if(child.nodeType!==1||!child.matches('svg,span,b,i,strong,small,em'))continue;
          const copy=child.cloneNode(true);
          copy.querySelectorAll('button,input,a,video,canvas,iframe,object,script,style,audio,select,textarea,[contenteditable]').forEach(n=>n.remove());
          for(const node of [copy,...copy.querySelectorAll('*')]){
            for(const attr of [...node.attributes])
              if(/^(id|name|role|tabindex|autofocus|on.*|aria-.*|data-qg-.*)$/i.test(attr.name))node.removeAttribute(attr.name);
          }
          mark.append(copy);
        }
        ink.append(mark);
      }
    }
    m.measure=()=>{
      const previous=chosen?.node;
      rect=el.getBoundingClientRect();
      const before=el.clientLeft,top=el.clientTop;
      // 镜片是宿主的绝对定位子元素，会随滚动内容一起平移。
      // 因此标签坐标必须加上 scrollLeft 转成「内容坐标」，滚动时镜片才能与标签保持对齐；
      // 若沿用视口坐标，滚动后镜片会因容器平移 + 坐标重算产生双倍偏移。
      const scrollX=el.scrollLeft||0,scrollY=el.scrollTop||0;
      items=children().map((node,index)=>{
        const b=node.getBoundingClientRect();
        return {node,index,cx:b.left-rect.left-before+b.width/2+scrollX,w:b.width,h:b.height,top:b.top-rect.top-top+scrollY}
      });
      available=items.filter(it=>it.w&&it.h&&!q.off(it.node)).sort((a,b)=>a.cx-b.cx);
      origin=available[0]?.cx??0;stride=Math.max(1,available[0]?.w||1);
      for(const it of items)it.x=(it.cx-origin)/stride;
      origin+=before;
      chosen=getActual()||items.find(it=>it.node===previous)||items[m.cfg.selected??0]||available[0];
      if(!hold&&chosen&&available.length)setTarget(chosen,first);
      if(available.length)first=false;
      updateInk();
    };
    m.step=()=>{
      if(!hold&&press.t&&(m.cfg.reduced||(Math.abs(pos.x-pos.t)<.105&&Math.abs(pos.v)<2.8))){
        press.tune(18.5/m.cfg.release,.72);press.t=0;
      }
      speed.t=Math.min(1,Math.abs(pos.v)/8);
    };
    m.pending=()=>!hold&&!!press.t;
    m.paint=()=>{
      const w=el.clientWidth,h=el.clientHeight;
      const a=m.cfg.reduced?0:press.x,stretch=speed.x*m.cfg.stretch;
      const sx=1+a*(.15+.28*stretch),sy=1+a*(.29-.24*stretch);
      const cx=origin-el.clientLeft+pos.x*stride,W=width.x,H=Math.max(1,h-2*(m.cfg.inset??6));
      const focus=q.clamp(press.x);
      const reveal=m.cfg.appearance==='interaction';
      base(w/2,h/2,w,h,1,1,reveal?focus:.35*focus);
      pill(cx,h/2,available.length?W:0,H,sx,sy,focus,q.clamp(pos.v/12,-1,1));
      ink.style.clipPath='inset('+((h-H*sy)/2)+'px '+(w-cx-W*sx/2)+'px '+((h-H*sy)/2)+'px '+(cx-W*sx/2)+'px round 999px)';
      ink.style.opacity=available.length?(reveal?focus:1):0;
      ink.style.color=m.cfg.accent||'var(--qg-accent,currentColor)';
    };
    q.gesture(m,el,{
      start(e,p){
        if(e.target.closest('[data-qg-action],.qg-button'))return false;
        const overflow=el.scrollWidth>el.clientWidth+1;
        const touch=e.pointerType==='touch';
        // 鼠标在溢出标签栏上的拖动交给 enableTabsDragScroll 做内容滚动；
        // 触屏则保留按压反馈，但不能 preventDefault —— 否则横向滑动无法滚出界面外的按钮。
        if(overflow&&!touch)return false;
        m.measure();
        if(!available.length||items.some(it=>it.node.contains(e.target)&&q.off(it.node)))return false;
        const t=u(e),near=closest(t,chosen);
        const pick=Math.abs(t-pos.x)<.51?pos.x:near.x;
        hold={offset:t-pick,from:chosen,nativeScroll:overflow&&touch};
        press.tune(28,.78);press.t=1;
        pos.tune(39*m.cfg.follow,.86);width.tune(39,.86);
        pos.t=pick;width.t=near.w;
        if(!hold.nativeScroll)e.preventDefault();
        suppressed=false;
      },
      move(e,p,dx,dy){
        if(!hold)return;
        // 触屏横向滑动超过阈值即判定为「查看后面的按钮」，交还浏览器原生滚动，
        // 同时取消本次按压，避免松手误选；轻微的按下拖动仍保留玻璃跟随效果。
        if(hold.nativeScroll&&Math.abs(dx)>8&&Math.abs(dx)>Math.abs(dy)*1.2){
          m.cancel();return;
        }
        const t=u(e)-hold.offset*Math.max(0,1-Math.abs(dx)/stride*2);
        const bounded=q.clamp(t,available[0].x,available[available.length-1].x);
        pos.t=bounded+.18*Math.tanh(t-bounded);
        width.t=closest(t,hold.from).w;
      },
      end(e,p){
        const from=hold.from;hold=null;
        const valid=e&&e.clientY>=rect.top-72&&e.clientY<=rect.bottom+72;
        const it=valid?closest(u(e),from):null;
        const picked=it&&!q.off(it.node)?it:getActual()||chosen;
        const cap=.55+6.8*Math.abs((picked?.x??0)-pos.x);
        pos.v=cap*Math.tanh(pos.v/cap);
        pos.tune((valid?17.8:23)/m.cfg.release,.85);width.tune(pos.k,.85);
        suppressed=true;
        if(it?.node===chosen?.node&&!p.drag&&m.cfg.reselect){
          if(m.cfg.onSelect)m.cfg.onSelect(it.index,it.node);else it.node.click();
        }
        select(picked,!!it);
        setTarget(getActual()||chosen);
      }
    });
    m.on(el,'click',e=>{
      if(e.target.closest('[data-qg-action],.qg-button'))return;
      if(suppressed&&e.detail){e.stopImmediatePropagation();e.preventDefault();suppressed=false;return}
      const item=items.find(it=>it.node.contains(e.target));
      if(!item)return;
      if(q.off(item.node)){e.preventDefault();e.stopImmediatePropagation();return}
      // Native keyboard and accessibility clicks also reach callback-only integrations.
      if(m.cfg.onSelect&&item.node!==chosen?.node)m.cfg.onSelect(item.index,item.node);
      queueMicrotask(()=>select(getActual()||item,false));
    },true);
    m.on(el,'keydown',e=>{
      if(!m.cfg.keyboard||!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
      const i=available.findIndex(it=>it.node.contains(e.target));
      if(i<0)return;
      const n=available.length;
      const j=e.key==='Home'?0:e.key==='End'?n-1:(i+(e.key==='ArrowLeft'?-1:1)+n)%n;
      e.preventDefault();available[j].node.focus();select(available[j],true);
    });
    const watch=new MutationObserver(records=>{
      if(records.every(r=>ink.contains(r.target)))return;
      if(hold&&records.some(r=>!ink.contains(r.target)&&(r.type==='childList'||['disabled','aria-disabled','hidden'].includes(r.attributeName))))m.cancel();
      m.refresh();
    });
    watch.observe(el,{subtree:true,childList:true,attributeFilter:['aria-selected','aria-current','disabled','aria-disabled','hidden']});
    m.undo(()=>watch.disconnect());
  });
})(window.QyinGlass);

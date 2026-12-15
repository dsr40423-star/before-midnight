/* 让每一张画活过来。
   两层：底下 WebGL 让画本身动（分层视差、角色动作、水波、冲击波、发光），
   上面 2D 画布画粒子。SCENES 里每一天一段自己的戏。
   坐标一律用画面比例 (u,v)：左上角 0,0 右下角 1,1。 */
(function(){
'use strict';
const W = 1600, H = 900, TAU = Math.PI*2;
const rnd = (a,b)=> a + Math.random()*(b-a);
const pick = a => a[Math.random()*a.length|0];
const clamp = v => Math.max(0, Math.min(1, v));
const ease = v => { v=clamp(v); return v*v*(3-2*v); };
/* 弹一下：0 之前为 0，之后来回晃几下停住 */
const spring = (t, f=18, d=5) => t<0 ? 0 : Math.exp(-d*t)*Math.sin(f*t);
/* 一段时间内 0→1→0 */
const bell = (t, a, b) => t<a||t>b ? 0 : Math.sin(Math.PI*(t-a)/(b-a));
const span = (t, a, b) => ease((t-a)/(b-a));

/* ---------------- 数据 ---------------- */
const loading = {};
function loadData(key){
  if(window.LIVE_DATA && LIVE_DATA[key]) return Promise.resolve(LIVE_DATA[key]);
  return loading[key] || (loading[key] = new Promise((ok,no)=>{
    const s=document.createElement('script'); s.src=`images/live/${key}.js`;
    s.onload=()=>ok(LIVE_DATA[key]); s.onerror=()=>{ delete loading[key]; no(); };
    document.head.appendChild(s);
  }));
}
const img = src => new Promise((ok,no)=>{ const i=new Image(); i.onload=()=>ok(i); i.onerror=no; i.src=src; });

/* ---------------- 全站唯一的声音：爆炸 ---------------- */
let ac=null;
function unlock(){ const A=window.AudioContext||window.webkitAudioContext; if(!A) return; ac=ac||new A(); if(ac.state==='suspended') ac.resume(); }
addEventListener('pointerdown',unlock,{capture:true}); addEventListener('keydown',unlock,{capture:true});
function boom(){
  if(!ac||ac.state!=='running') return;
  const t=ac.currentTime, out=ac.createDynamicsCompressor(); out.connect(ac.destination);
  /* 气浪：一团越来越闷的噪声 */
  const len=Math.floor(ac.sampleRate*1.8), buf=ac.createBuffer(1,len,ac.sampleRate), d=buf.getChannelData(0);
  for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.2);
  const n=ac.createBufferSource(); n.buffer=buf;
  const lp=ac.createBiquadFilter(); lp.type='lowpass'; lp.frequency.setValueAtTime(3600,t); lp.frequency.exponentialRampToValueAtTime(90,t+1.4);
  const ng=ac.createGain(); ng.gain.setValueAtTime(.9,t); ng.gain.exponentialRampToValueAtTime(.001,t+1.8);
  n.connect(lp).connect(ng).connect(out); n.start(t);
  /* 胸口那一下 */
  const o=ac.createOscillator(), og=ac.createGain(); o.frequency.setValueAtTime(130,t); o.frequency.exponentialRampToValueAtTime(32,t+.7);
  og.gain.setValueAtTime(1,t); og.gain.exponentialRampToValueAtTime(.001,t+.9); o.connect(og).connect(out); o.start(t); o.stop(t+1);
}

/* ---------------- 着色器 ---------------- */
const VS = 'attribute vec2 a; varying vec2 v; void main(){ v=vec2(a.x*.5+.5,.5-a.y*.5); gl_Position=vec4(a,0.,1.); }';
const FS = `
precision mediump float;
varying vec2 v;
uniform sampler2D pic, msk, pic0;
uniform float pre;
uniform vec2 ptr, shake;
uniform float t, par, flash, dim, bolt;
uniform vec3 flashC, punch;
uniform vec4 ring[3];
uniform vec4 mv[4], mt[4];
uniform vec4 wp[4]; uniform vec3 wk[4];
uniform vec4 gl[5]; uniform vec3 gc[5];
uniform vec4 spin, soot;
const float A = 1.7778;
float hash(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec2 p = (v-.5)/1.025 + .5;
  p = punch.xy + (p-punch.xy)/(1.+punch.z);
  p += shake;
  for(int i=0;i<3;i++){
    if(ring[i].w>0.){ vec2 d=(p-ring[i].xy)*vec2(A,1.); float r=length(d);
      float x=(r-ring[i].z)*13.; p -= d/max(r,.001)/vec2(A,1.)*exp(-x*x)*ring[i].w*.055; }
  }
  float m = texture2D(msk,p).r;
  p -= ptr*par*.013*(m-.45);
  p.y += sin(t*1.7+p.x*4.)*.0024*m*par;
  for(int i=0;i<4;i++){
    if(mv[i].z>0.){
      float w = smoothstep(1.3,.3,length((p-mv[i].xy)/mv[i].zw))*mix(.3,1.,m);
      vec2 pv = mv[i].xy + vec2(0.,mv[i].w*.8);
      vec2 d = (p-pv)*vec2(A,1.);
      float a = -mt[i].z*w;
      d = mat2(cos(a),sin(a),-sin(a),cos(a))*d/(1.+mt[i].w*w);
      p = pv + d/vec2(A,1.) - mt[i].xy*w;
    }
  }
  if(spin.z>0.){
    vec2 d=(p-spin.xy)*vec2(A,1.); float r=length(d), R=spin.z*A;
    if(r<R){ float a=spin.w*smoothstep(R,R*.93,r); d=mat2(cos(a),sin(a),-sin(a),cos(a))*d; p=spin.xy+d/vec2(A,1.); }
  }
  for(int i=0;i<4;i++){
    if(wp[i].z>0.){
      float w = smoothstep(1.,.25,length((p-wp[i].xy)/wp[i].zw));
      vec2 q = p*vec2(A,1.)*wk[i].z;
      vec2 n = vec2(noise(q+vec2(t*wk[i].y,t*wk[i].y*.6)), noise(q+vec2(31.-t*wk[i].y,7.+t*wk[i].y)))-.5;
      p += n*wk[i].x*w;
    }
  }
  vec3 c = mix(texture2D(pic,p).rgb, texture2D(pic0,p).rgb, pre);
  vec3 bloom = vec3(0.);
  for(int i=0;i<8;i++){ float a=float(i)*.7854; vec2 o=vec2(cos(a),sin(a)*A);
    bloom += max(texture2D(pic,p+o*.006).rgb-.72,0.) + max(texture2D(pic,p+o*.015).rgb-.75,0.); }
  c += bloom*(.045+.015*sin(t*1.3))*(1.-pre)*(1.-c*.8);
  if(bolt>0.){ float k=smoothstep(.12,.34,c.b-c.r)*smoothstep(.55,.85,c.b)*smoothstep(.45,.7,c.g); c += k*bolt*vec3(.4,.8,1.); }
  vec3 lit = c;
  c *= 1.-dim;
  for(int i=0;i<5;i++){
    if(gl[i].w>0.){ vec2 d=(v-gl[i].xy)*vec2(1.,.5625); float f=exp(-dot(d,d)/(gl[i].z*gl[i].z))*gl[i].w;
      c += lit*dim*min(f,1.) + gc[i]*f*(lit*.75+.16); }
  }
  if(soot.w>0.){ vec2 d=(p-soot.xy)*vec2(A,1.);
    float s=smoothstep(soot.z*A, soot.z*A*.3, length(d)+(noise(p*70.)-.5)*.09)*soot.w;
    c = mix(c, c*vec3(.16,.13,.12), s); }
  /* 动画电影的调色：颜色更饱满，对比更清楚 */
  float luma = dot(c, vec3(.299,.587,.114));
  c = mix(vec3(luma), c, 1.1);
  c = mix(c, c*c*(3.-2.*c), .14);
  float edge = length((v-.5)*vec2(1.,.82));
  c *= mix(vec3(1.), vec3(.94,.88,.83), smoothstep(.45,.85,edge));
  c += vec3(.02,.012,.006)*(1.-c);
  c = mix(c, flashC, clamp(flash,0.,1.));
  gl_FragColor = vec4(c,1.);
}`;

/* ---------------- 一个播放器 ---------------- */
function create(){
  const glc=document.createElement('canvas'), pc=document.createElement('canvas'), back=document.createElement('canvas'), front=document.createElement('canvas');
  glc.className='live-gl'; pc.className='live-fx';
  const x=pc.getContext('2d');
  const gl=glc.getContext('webgl',{preserveDrawingBuffer:true, antialias:false});
  let U={}, texP, texM, texB, ready=false, hasBefore=false, loops=0;
  if(gl){
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
    const pr=gl.createProgram(); gl.attachShader(pr,sh(gl.VERTEX_SHADER,VS)); gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,FS)); gl.linkProgram(pr); gl.useProgram(pr);
    const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const a=gl.getAttribLocation(pr,'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
    for(const n of ['pic','msk','ptr','shake','t','par','flash','dim','bolt','flashC','punch','ring','mv','mt','wp','wk','gl','gc','spin','soot','pic0','pre']) U[n]=gl.getUniformLocation(pr,n);
    const tex=unit=>{ const tx=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,tx);
      [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T].forEach(k=>gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE));
      [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER].forEach(k=>gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR)); return tx; };
    texP=tex(0); texM=tex(1); texB=tex(2); gl.uniform1i(U.pic,0); gl.uniform1i(U.msk,1); gl.uniform1i(U.pic0,2);
  }

  const occ=document.createElement('canvas'); occ.width=640; occ.height=360; /* 前景的剪影，用来挡住"身后"的粒子 */
  let parts=[], scene=null, T=0, clock=0, prevT=-1, raf=0, last=0, token=0, host=null;
  let flashV=0, flashC=[1,1,1], shakeV=0, rings=[], acc={}, frame={};
  const ptr={x:0,y:0,tx:0,ty:0,seen:0};

  /* ---- 给剧本用的工具 ---- */
  const sprites={};
  function sprite(color){
    if(sprites[color]) return sprites[color];
    const c=document.createElement('canvas'); c.width=c.height=64; const g=c.getContext('2d');
    const r=g.createRadialGradient(32,32,0,32,32,32);
    r.addColorStop(0,`rgba(${color},1)`); r.addColorStop(.45,`rgba(${color},.62)`); r.addColorStop(1,`rgba(${color},0)`);
    g.fillStyle=r; g.fillRect(0,0,64,64); return sprites[color]=c;
  }
  /* 云气：很多小团叠出来的，不是一个圆 */
  function cloud(color){
    const key='c'+color; if(sprites[key]) return sprites[key];
    const c=document.createElement('canvas'); c.width=c.height=128; const g=c.getContext('2d');
    for(let i=0;i<46;i++){ const a=rnd(0,TAU), d=Math.sqrt(Math.random())*40, r=rnd(8,24), cx=64+Math.cos(a)*d, cy=64+Math.sin(a)*d;
      const gr=g.createRadialGradient(cx,cy,0,cx,cy,r); gr.addColorStop(0,`rgba(${color},.17)`); gr.addColorStop(1,`rgba(${color},0)`); g.fillStyle=gr; g.fillRect(cx-r,cy-r,r*2,r*2); }
    return sprites[key]=c;
  }
  const S = {
    get t(){ return T; }, get clock(){ return clock; },
    hit(at){ return prevT<at && T>=at; },
    rate(id, per, fn){ acc[id]=(acc[id]||0)+per*frame.dt; while(acc[id]>=1){ acc[id]--; fn(); } },
    add(o){ if(parts.length>700) parts.shift();
      parts.push(Object.assign({type:'glow',c:'255,255,255',vx:0,vy:0,g:0,drag:0,life:1,age:0,r:8,grow:0,a:1,rot:0,vr:0,sway:0,back:false,add:false},o,{x:o.u*W,y:o.v*H})); },
    burst(n, fn){ for(let i=0;i<n;i++) S.add(fn(i,n)); },
    flash(v, color){ flashV=Math.max(flashV,v); flashC=color||[1,.97,.9]; },
    shake(v){ shakeV=Math.max(shakeV,v); },
    ring(u,v,o={}){ rings.push(Object.assign({u,v,age:0,life:.9,max:.9,k:1},o)); },
    move(i,cx,cy,rx,ry,dx=0,dy=0,rot=0,scale=0){ frame.mv.set([cx,cy,rx,ry],i*4); frame.mt.set([dx,dy,rot,scale],i*4); },
    warp(i,cx,cy,rx,ry,amp,speed=1,freq=9){ frame.wp.set([cx,cy,rx,ry],i*4); frame.wk.set([amp,speed,freq],i*3); },
    glow(i,u,v,r,k,c=[1,.72,.36]){ frame.gl.set([u,v,r,k],i*4); frame.gc.set(c,i*3); },
    flicker(seed){ return .82 + Math.sin(clock*11+seed)*.08 + Math.sin(clock*23+seed*3)*.06 + Math.random()*.06; },
    dim(v){ frame.dim=v; }, before(v){ if(hasBefore) frame.pre=v; },
    get hasBefore(){ return hasBefore; }, get loops(){ return loops; },
    boom(){ if(raf && !loops) boom(); },   /* 自动循环时不再响，重演时才响 */ bolt(v){ frame.bolt=v; },
    punch(u,v,k){ frame.punch=[u,v,k]; }, spin(u,v,r,a){ frame.spin=[u,v,r,a]; }, soot(u,v,r,a){ frame.soot=[u,v,r,a]; },
    /* 常用的几样 */
    snow(n=14, o={}){ S.rate('snow'+(o.back?'b':'f'), n, ()=>S.add(Object.assign({u:rnd(-.05,1.05),v:-.03,vx:rnd(-20,20),vy:rnd(50,120),r:rnd(2.5,6),life:12,a:.85,sway:30},o))); },
    ember(u,v,w=.05,n=8){ S.rate('ember'+u, n, ()=>S.add({u:u+rnd(-w,w),v,c:pick(['255,190,90','255,140,60','255,225,150']),vx:rnd(-25,25),vy:rnd(-150,-60),r:rnd(3,7),life:rnd(1,2.4),sway:50,add:true})); },
    steam(u,v,n=6,c='255,250,240'){ S.rate('steam'+u, n, ()=>S.add({type:'puff',u:u+rnd(-.015,.015),v,c,vx:rnd(-12,12),vy:rnd(-75,-40),r:rnd(12,22),grow:34,life:rnd(1.6,2.6),a:.34,sway:24})); },
    sparkle(u,v,o={}){ S.add(Object.assign({type:'star',u,v,c:'255,238,180',r:rnd(12,30),life:rnd(.5,1.1),add:true,vr:rnd(-1,1)},o)); },
    twinkle(n,u0,v0,u1,v1,o={}){ S.rate('tw'+u0+v0, n, ()=>S.sparkle(rnd(u0,u1),rnd(v0,v1),o)); },
    puff(u,v,n,c,o={}){ S.burst(n,()=>{ const a=rnd(0,TAU), s=rnd(.15,1)*(o.speed||320); return Object.assign({type:'puff',u,v,rot:rnd(0,TAU),c:Array.isArray(c)?pick(c):c,vx:Math.cos(a)*s,vy:Math.sin(a)*s*.7+(o.up||0),drag:2.4,r:rnd(20,48),grow:rnd(30,80),life:rnd(1.2,2.4),a:o.alpha||.75},o.extra||{}); }); },
    sparks(u,v,n,c,o={}){ S.burst(n,()=>{ const a=rnd(o.a0??0,o.a1??TAU), s=rnd(.3,1)*(o.speed||900); return {type:'streak',u,v,c:Array.isArray(c)?pick(c):c,vx:Math.cos(a)*s,vy:Math.sin(a)*s,g:o.g??500,drag:1.6,r:rnd(2,5),life:rnd(.4,1.1),add:true}; }); },
    shards(u,v,n,colors,o={}){ S.burst(n,()=>({type:'shard',u,v,c:pick(colors),vx:rnd(-1,1)*(o.speed||620),vy:rnd(-1,.15)*(o.speed||620),g:1300,drag:.6,r:rnd(7,22),life:rnd(.9,1.6),rot:rnd(0,TAU),vr:rnd(-9,9)})); },
    firework(u,v,c,o={}){ const n=o.n||56; for(let i=0;i<n;i++){ const a=TAU*i/n, s=rnd(.75,1.1)*(o.speed||330); S.add({type:'streak',u,v,c,vx:Math.cos(a)*s,vy:Math.sin(a)*s,g:110,drag:1.5,r:3.6,life:rnd(1.1,1.7),add:true,back:o.back}); }
      S.add({u,v,c,r:150,life:.5,add:true,a:.8,back:o.back}); },
    bolts(u,v,len,n=1,o={}){ for(let i=0;i<n;i++){ const a=o.spread?rnd(o.a0,o.a1):rnd(0,TAU), l=len*rnd(.45,1); S.add({type:'bolt',u,v,c:'150,230,255',len:l,ang:a,r:rnd(3,7),life:o.life||rnd(.12,.34),add:true}); } },
  };

  /* ---- 画粒子 ---- */
  function drawPart(g,p){
    const k=p.age/p.life, a=p.a*(k<.12?k/.12:1-Math.max(0,(k-.55)/.45));
    if(a<=0) return;
    const r=Math.max(.1,p.r+p.grow*p.age);
    g.globalAlpha=clamp(a); g.globalCompositeOperation=p.add?'lighter':'source-over';
    if(p.type==='glow'){ const d=r*3; g.drawImage(sprite(p.c),p.x-d/2,p.y-d/2,d,d); return; }
    if(p.type==='puff'){ const d=r*3.2; g.save(); g.translate(p.x,p.y); g.rotate(p.rot+p.age*(p.r%2<1?.5:-.5)); g.drawImage(cloud(p.c),-d/2,-d/2,d,d); g.restore(); return; }
    g.save(); g.translate(p.x,p.y); g.fillStyle=g.strokeStyle = p.c[0]==='#' ? p.c : `rgb(${p.c})`; g.lineCap='round';
    if(p.type==='streak'){ g.lineWidth=r; g.beginPath(); g.moveTo(0,0); g.lineTo(-p.vx*.045,-p.vy*.045); g.stroke(); }
    else if(p.type==='star'){ g.rotate(p.rot); const s=r*Math.sin(Math.PI*clamp(k)); g.beginPath();
      for(let i=0;i<8;i++){ const q=i*Math.PI/4, l=i%2?s*.16:s; g.lineTo(Math.cos(q)*l,Math.sin(q)*l); } g.fill(); }
    else if(p.type==='shard'){ g.rotate(p.rot); g.beginPath(); g.moveTo(-r,-r*.35); g.lineTo(r*.9,-r*.1); g.lineTo(-r*.2,r*.5); g.fill(); }
    else if(p.type==='bubble'){ g.lineWidth=2.5; g.beginPath(); g.arc(0,0,r,0,TAU); g.stroke(); g.globalAlpha*=.3; g.fill(); g.globalAlpha=clamp(a); g.fillStyle='#fff'; g.beginPath(); g.arc(-r*.35,-r*.35,r*.2,0,TAU); g.fill(); }
    else if(p.type==='petal'){ g.rotate(p.rot); g.scale(1,.45+.5*Math.abs(Math.sin(p.age*5))); g.beginPath(); g.moveTo(-r,0); g.quadraticCurveTo(0,-r*.8,r,0); g.quadraticCurveTo(0,r*.8,-r,0); g.fill(); }
    else if(p.type==='ball'){ const gr=g.createRadialGradient(-r*.3,-r*.3,r*.1,0,0,r); gr.addColorStop(0,'#fff'); gr.addColorStop(1,`rgb(${p.c})`); g.fillStyle=gr; g.beginPath(); g.arc(0,0,r,0,TAU); g.fill(); }
    else if(p.type==='line'){ g.lineWidth=r; g.beginPath(); g.moveTo(0,0); g.lineTo(p.len,0); g.stroke(); }
    else if(p.type==='bolt'){ g.shadowColor='#6fd8ff'; g.shadowBlur=24; let px=0,py=0; const n=7;
      for(const [w,col] of [[r*2,'rgba(90,200,255,.6)'],[r*.8,'#fff']]){ g.strokeStyle=col; g.lineWidth=w; g.beginPath(); g.moveTo(0,0); px=0; py=0;
        for(let i=1;i<=n;i++){ const d=p.len*i/n, j=(i<n?rnd(-.16,.16):0)*p.len; px=Math.cos(p.ang)*d-Math.sin(p.ang)*j; py=Math.sin(p.ang)*d+Math.cos(p.ang)*j; g.lineTo(px,py); } g.stroke(); } }
    g.restore();
  }
  /* ---- 一帧 ---- */
  function step(dt){
    clock+=dt; prevT=T; T+=dt;
    if(scene.loop && T>scene.loop){ T=0; prevT=-1; loops++; }
    frame={dt, pre:0, dim:0, bolt:0, punch:[.5,.5,0], spin:[0,0,0,0], soot:[0,0,0,0], mv:new Float32Array(16), mt:new Float32Array(16), wp:new Float32Array(16), wk:new Float32Array(12), gl:new Float32Array(20), gc:new Float32Array(15)};
    flashV*=Math.exp(-dt*5.5); shakeV*=Math.exp(-dt*4.2);
    scene.run(T,S);
    S.rate('bokehB',1.6,()=>S.add({u:rnd(0,1),v:rnd(.1,1.05),c:pick(['150,200,255','255,214,150']),vx:rnd(-14,14),vy:rnd(-34,-8),r:rnd(6,20),life:rnd(3,6),a:.26,add:true,back:true}));
    S.rate('bokehF',5,()=>S.add({u:rnd(0,1),v:rnd(.2,1),c:pick(['255,232,170','170,235,255']),vx:rnd(-20,20),vy:rnd(-50,-14),r:rnd(1.6,4),life:rnd(2,4),a:.9,add:true,sway:26}));
    if(ptr.seen && performance.now()-ptr.seen<120) S.rate('trail',44,()=>S.add({u:(ptr.tx+1)/2+rnd(-.008,.008),v:(ptr.ty+1)/2+rnd(-.012,.012),c:pick(['130,232,255','255,236,180']),vx:rnd(-40,40),vy:rnd(-70,10),r:rnd(3,8),life:rnd(.4,1),add:true}));
    parts=parts.filter(p=>(p.age+=dt)<p.life);
    for(const p of parts){
      const f=Math.exp(-p.drag*dt); p.vx*=f; p.vy=p.vy*f+p.g*dt;
      p.x+=(p.vx+Math.sin(clock*2+p.r*9)*p.sway)*dt; p.y+=p.vy*dt; p.rot+=p.vr*dt;
    }
    rings=rings.filter(r=>(r.age+=dt)<r.life);
  }
  function draw(){
    const cw=host.clientWidth, ch=host.clientHeight; if(!cw||!ch) return;
    const dpr=Math.min(devicePixelRatio||1,1.6), w=Math.round(cw*dpr), h=Math.round(ch*dpr);
    if(pc.width!==w||pc.height!==h){ for(const c of [pc,back,glc,front]){ c.width=w; c.height=h; } }
    const sx=rnd(-1,1)*shakeV/1600, sy=rnd(-1,1)*shakeV/900;
    if(gl&&ready){
      gl.viewport(0,0,w,h);
      gl.uniform1f(U.t,clock); gl.uniform1f(U.par,scene.par??1); gl.uniform2f(U.ptr,ptr.x,ptr.y); gl.uniform2f(U.shake,sx,sy);
      gl.uniform1f(U.pre,frame.pre); gl.uniform1f(U.flash,flashV); gl.uniform3fv(U.flashC,flashC); gl.uniform1f(U.dim,frame.dim); gl.uniform1f(U.bolt,frame.bolt);
      gl.uniform3fv(U.punch,frame.punch); gl.uniform4fv(U.spin,frame.spin); gl.uniform4fv(U.soot,frame.soot);
      const rg=new Float32Array(12); rings.slice(-3).forEach((r,i)=>rg.set([r.u,r.v,r.age/r.life*r.max,(1-r.age/r.life)*r.k],i*4));
      gl.uniform4fv(U.ring,rg);
      gl.uniform4fv(U.mv,frame.mv); gl.uniform4fv(U.mt,frame.mt); gl.uniform4fv(U.wp,frame.wp); gl.uniform3fv(U.wk,frame.wk);
      gl.uniform4fv(U.gl,frame.gl); gl.uniform3fv(U.gc,frame.gc);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    }
    const k=w/W, kx=-sx*W, ky=-sy*H;
    const bg=back.getContext('2d'); bg.setTransform(1,0,0,1,0,0); bg.clearRect(0,0,w,h); bg.setTransform(k,0,0,h/H,0,0);
    let any=false; for(const p of parts) if(p.back){ drawPart(bg,p); any=true; }
    x.setTransform(1,0,0,1,0,0); x.clearRect(0,0,w,h);
    if(any){ bg.setTransform(1,0,0,1,0,0); bg.globalAlpha=1; bg.globalCompositeOperation='destination-out'; bg.drawImage(occ,0,0,w,h); bg.globalCompositeOperation='source-over';
      x.globalAlpha=1; x.globalCompositeOperation='source-over'; x.drawImage(back,0,0); }
    x.setTransform(k,0,0,h/H,kx*k,ky*(h/H));
    for(const p of parts) if(!p.back) drawPart(x,p);
    x.globalCompositeOperation='source-over'; x.globalAlpha=1;
    if(scene.over){ x.save(); scene.over(x,T,S,W,H); x.restore(); }
    x.globalAlpha=1;
  }
  function loop(now){
    const dt=Math.min(.05,(now-last)/1000||.016); last=now;
    if(now-ptr.seen>2500){ ptr.tx=Math.sin(clock*.55)*.55; ptr.ty=Math.cos(clock*.4)*.35; }
    ptr.x+=(ptr.tx-ptr.x)*.06; ptr.y+=(ptr.ty-ptr.y)*.06;
    step(dt); draw();
    raf=requestAnimationFrame(loop);
  }
  function onPointer(e){ const r=glc.getBoundingClientRect(); if(!r.width) return; ptr.tx=((e.clientX-r.left)/r.width-.5)*2; ptr.ty=((e.clientY-r.top)/r.height-.5)*2; ptr.seen=performance.now(); }

  function reset(){ T=0; prevT=-1; parts=[]; rings=[]; flashV=0; shakeV=0; acc={}; }
  const api = {
    async play(el, key, o={}){
      api.stop(); const my=++token;
      const data=await loadData(key); const [p,m]=await Promise.all([img(data.img), img(data.mask)]);
      if(my!==token) return false;
      host=el; scene=SCENES[key]; reset(); clock=0; loops=0;
      const og=occ.getContext('2d'); og.clearRect(0,0,640,360); og.drawImage(m,0,0,640,360);
      const d=og.getImageData(0,0,640,360), q=d.data; for(let i=0;i<q.length;i+=4){ q[i+3]=Math.max(0,Math.min(255,(q[i]-60)*1.8)); } og.putImageData(d,0,0);
      if(gl){
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,texP); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,p);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,texM); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,m);
        hasBefore=false;
        try{ const b=await img(`images/before/${key}.webp`).catch(()=>img(`images/before/${key}.png`)); if(my!==token) return false;
          gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,texB); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,b); hasBefore=true; }
        catch(_){ gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,texB); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,p); }
        if(my!==token) return false;
        ready=true; host.appendChild(glc);
      }
      host.appendChild(pc);
      glc.style.opacity=pc.style.opacity=0;
      addEventListener('pointermove',onPointer);
      if(o.still!==undefined) return true;
      if(o.from){ T=o.from; prevT=o.from; }
      last=performance.now(); raf=requestAnimationFrame(loop);
      requestAnimationFrame(()=>{ glc.style.opacity=pc.style.opacity=1; });
      return true;
    },
    /* 快进到第 t 秒停住，检查画面用 */
    seek(t){ cancelAnimationFrame(raf); raf=0; reset(); clock=0; ptr.x=ptr.y=0; while(T<t-1e-6) step(Math.min(1/30,t-T)); draw(); glc.style.transition=pc.style.transition='none'; glc.style.opacity=pc.style.opacity=1; },
    replay(){ if(!raf) return; T=0; prevT=-1; loops=0; acc={}; },
    /* 点一下画：那里漾开一圈光，弹出几颗星；很快再点一下就从头演一遍 */
    poke(cx,cy){ if(!raf) return; const r=glc.getBoundingClientRect(), u=(cx-r.left)/r.width, v=(cy-r.top)/r.height;
      const t0=performance.now(); if(t0-(api.last||0)<450) return api.replay(); api.last=t0;
      S.ring(u,v,{max:.34,life:.9,k:.9}); shakeV=Math.max(shakeV,5);
      for(let i=0;i<22;i++){ const a=rnd(0,TAU), q=rnd(80,360); S.add({type:'star',u,v,c:pick(['255,238,180','150,232,255']),vx:Math.cos(a)*q,vy:Math.sin(a)*q,drag:3,r:rnd(9,24),life:rnd(.5,1.1),add:true}); } },
    stop(){ token++; cancelAnimationFrame(raf); raf=0; ready=false; removeEventListener('pointermove',onPointer); glc.remove(); pc.remove(); parts=[]; },
    get running(){ return !!raf; }
  };
  return api;
}

/* ================================================================
   剧本：每张画一段。run(t,s) 每帧调用，t 是这一轮过了几秒。
   ================================================================ */
const RAINBOW=['236,92,160','90,205,190','255,176,70','150,110,220','120,220,120'];
const SCENES = {

/* 16 魔药课：坩埚越煮越凶，然后——炸了 */
day16:{ loop:10, run(t,s){
  const [cu,cv]=[.40,.585], B=1.9;
  s.glow(0,.06,.18,.2,.4+.08*Math.sin(s.clock),[1,.9,.7]);
  s.warp(0,.40,.13,.30,.24,.028+.02*spring(t-B,6,1),.55,6);
  s.before(t<B ? (s.loops?span(t,0,.7):1) : 0);
  if(t<B){
    const k=t/B;
    s.rate('bub',6+k*k*70,()=>s.add({type:'bubble',u:cu+rnd(-.045,.045),v:cv,c:pick(['130,240,150','180,140,255','120,220,255']),vy:rnd(-190,-70),vx:rnd(-40,40),r:rnd(5,10+k*16),life:rnd(.5,1.1),sway:40}));
    s.move(0,cu,.68,.10,.17, Math.sin(t*60)*.004*k*k, 0, Math.sin(t*47)*.03*k*k, .05*k*k+.02*Math.sin(t*30)*k);
    s.glow(1,cu,cv,.07+.06*k,k*(.8+.3*Math.sin(t*26)),[.5,1,.5]);
    s.shake(k*k*5); s.dim(.22*k);
  }
  if(s.hit(B)){
    s.boom(); s.flash(1,[1,.95,.85]); s.shake(46); s.ring(cu,cv,{max:1.3,life:1,k:1.4});
    s.puff(cu,cv-.04,70,RAINBOW,{speed:780,up:-260,alpha:.8}); s.puff(cu,cv,16,'255,244,214',{speed:420,alpha:.9}); for(let i=0;i<70;i++) s.sparkle(cu+rnd(-.22,.26),cv+rnd(-.45,.12),{r:rnd(8,30),life:rnd(.5,1.8),c:pick(['255,232,150','190,240,255','255,190,230'])});
    s.sparks(cu,cv,110,['255,230,120','255,120,200','140,255,200'],{speed:1300});
    s.shards(cu,cv,16,['#bff5e4','#e2ccff','#ffe2a8'],{speed:900});
  }
  const a=t-B;
  if(a>0){
    s.punch(cu,cv,.07*Math.exp(-a*3));
    s.glow(1,cu,cv,.26,1.5*Math.exp(-a*1.6),[1,.75,.5]);
    /* 蛋蛋被气浪掀得往后一仰，老师吓得跳起来 */
    s.move(1,.17,.55,.18,.42, -.026*Math.exp(-a*1.1)-.014*spring(a,13,2.5), -.01*spring(a,16,4), -.12*Math.exp(-a*1.3)-.05*spring(a,13,2.5), 0);
    s.move(2,.69,.45,.10,.34, 0, -Math.abs(spring(a-.08,11,3))*.07);
    s.move(0,cu,.68,.10,.17, 0, 0, spring(a,22,3)*.09, spring(a,19,3.5)*.12);
    s.soot(.163,.375,.052, .5*span(t,B+.05,B+.25)*(1-span(t,6,8)));
    s.rate('smoke',t<6?14:0,()=>s.add({type:'puff',u:cu+rnd(-.05,.05),v:cv-.03,c:pick(RAINBOW),vy:rnd(-190,-100),vx:rnd(-60,60),r:rnd(20,34),grow:55,life:2.6,a:.5,sway:40}));
    if(a>.6&&t<6.5) for(let i=0;i<3;i++){ const q=s.clock*4+i*TAU/3; s.rate('dz'+i,26,()=>s.add({type:'star',u:.165+Math.cos(q)*.075,v:.17+Math.sin(q)*.035,c:'255,224,110',r:19,life:.24,add:false})); }
  }
  s.twinkle(4,.2,.05,.6,.35);
}},

/* 17 图书馆：书页发光，画里的羊山飘出金色的光 */
day17:{ loop:11, run(t,s){
  const on=span(t,.8,2.6)*(1-span(t,9,11));
  s.dim(.3*on);
  s.glow(0,.262,.62,.12+.015*Math.sin(s.clock*7),s.flicker(1)*.9);
  s.glow(1,.92,.085,.10,.55,[.7,.8,1]);
  s.glow(2,.60,.58,.23,on*(.75+.12*Math.sin(s.clock*3)),[1,.82,.45]);
  s.warp(0,.61,.70,.17,.13,.012*on,.5,11);
  s.move(0,.27,.30,.17,.30, 0, .006*Math.sin(s.clock*1.3), .02*Math.sin(s.clock*.8), 0);
  s.rate('vortex',on*55,()=>{ const q=rnd(0,TAU), d=rnd(.02,.13); s.add({u:.60+Math.cos(q)*d,v:.62+Math.sin(q)*d*.7,c:pick(['255,214,120','255,240,190','255,180,90']),vx:-Math.sin(q)*190,vy:Math.cos(q)*90-rnd(90,230),drag:.5,r:rnd(3,8),life:rnd(1.4,3),add:true,sway:60}); });
  s.rate('pagesnow',on*24,()=>s.add({u:rnd(.45,.78),v:rnd(.3,.42),vy:rnd(50,100),r:rnd(2,4),life:rnd(1.4,2.6),a:.9,sway:20}));
  s.twinkle(on*9,.45,.15,.78,.7);
  if(s.hit(.9)){ s.ring(.60,.60,{max:.8,life:1.4,k:.5}); }
}},

/* 18 酒馆：NONO 抡起拳头，桌子裂了 */
day18:{ loop:6.5, run(t,s){
  const [fu,fv]=[.53,.73], B=1.3, a=t-B;
  s.glow(0,.11,.17,.13,s.flicker(2)*.9,[1,.6,.25]); s.ember(.11,.19,.03,9);
  s.bolt(.25+.15*Math.sin(s.clock*9)+(t<B?t/B*.8:Math.exp(-a*2)*1.6));
  /* 拳头先抬起来，再砸下去 */
  const lift = t<B ? ease(t/1.05)*(1-ease((t-1.18)/.12)) : 0;
  s.move(0,.525,.62,.11,.24, 0, -.07*lift + (a>0?.02*Math.exp(-a*5):0), -.05*lift, .05*lift);
  s.move(1,.36,.34,.22,.34, 0, -.028*lift + (a>0?.012*spring(a,18,5):0), 0, .02*lift);
  if(t<B){
    s.rate('charge',t*70,()=>{ const q=rnd(0,TAU), d=rnd(.1,.22); s.add({type:'streak',u:fu+Math.cos(q)*d,v:fv-.07*lift+Math.sin(q)*d,c:'150,235,255',vx:-Math.cos(q)*d*W*3.4,vy:-Math.sin(q)*d*H*3.4,r:3,life:.3,add:true}); });
    s.glow(1,fu,fv-.14*lift,.09,t/B*1.1,[.4,.85,1]); s.dim(.28*span(t,0,B));
  }
  if(s.hit(B)){
    s.flash(.95,[.8,.96,1]); s.shake(52); s.ring(fu,fv,{max:1.3,life:.8,k:1.5});
    s.bolts(fu,fv,420,16,{life:.5}); s.sparks(fu,fv,90,['160,235,255','255,255,255'],{speed:1500});
    s.shards(fu,fv,46,['#7a4a24','#a8703c','#c79357','#4a2c16'],{speed:950});
    s.puff(fu,fv+.04,30,['150,120,95','190,165,135'],{speed:620,alpha:.6});
  }
  if(a>0){
    s.punch(fu,fv,.09*Math.exp(-a*3.5)); s.glow(1,fu,fv,.24,1.4*Math.exp(-a*2.2),[.45,.85,1]);
    s.rate('arc',a<2.2?14*(1-a/2.2):0,()=>s.bolts(fu+rnd(-.05,.05),fv+rnd(-.03,.03),150,1));
    s.move(2,.82,.45,.22,.42, 0, -Math.abs(spring(a-.1,10,2.6))*.06, spring(a-.1,9,2.6)*.05);
    s.move(3,.11,.66,.12,.30, 0, -Math.abs(spring(a-.05,12,3))*.075);
  }
  s.rate('zap',5,()=>s.bolts(pick([.37,.55]),pick([.42,.48]),90,1));
}},

/* 19 集市追逐：康康抱着书一个滑铲 */
day19:{ loop:6, run(t,s){
  const k=1-span(t,0,.9), a=t-.9;
  s.move(0,.56,.50,.20,.46, .075*k*k, -.02*Math.sin(Math.PI*k), .07*k - .04*spring(a,14,4), 0);
  s.move(1,.19,.47,.13,.30, .012*Math.sin(s.clock*13), -.014*Math.abs(Math.sin(s.clock*9)));
  s.move(2,.89,.45,.11,.30, -.012*Math.sin(s.clock*11), -.016*Math.abs(Math.sin(s.clock*8+1)));
  s.glow(0,.035,.10,.07,s.flicker(3)*.8);
  s.rate('speed',t<1.2?60:5,()=>s.add({type:'line',u:rnd(.45,1.1),v:rnd(.15,.9),vx:-rnd(2200,3400),len:rnd(90,260),r:rnd(2,4.5),life:.32,a:.75,back:t>=1.2}));
  s.rate('spray',t<2.6?130*(1-t/2.8):12,()=>s.add({type:'glow',u:.52+rnd(-.05,.04),v:.86,c:'245,250,255',vx:rnd(-80,620),vy:rnd(-460,-60),g:1100,r:rnd(3,11),life:rnd(.5,1)}));
  if(s.hit(.9)){ s.shake(20); s.puff(.53,.86,34,'240,248,255',{speed:640,alpha:.85}); }
  if(s.hit(1.6)){ for(let i=0;i<7;i++) s.add({type:'ball',u:.09+rnd(-.02,.02),v:.70,c:'196,48,36',vx:rnd(160,520),vy:rnd(-700,-380),g:1500,r:rnd(15,23),life:1.9}); }
  s.rate('feather',3,()=>s.add({type:'petal',u:rnd(.55,.68),v:rnd(.05,.18),c:'200,50,40',vx:rnd(-160,-40),vy:rnd(20,90),r:rnd(12,22),life:3,sway:60,vr:rnd(-3,3)}));
  s.snow(9,{back:true});
}},

/* 20 雪林：红糖把鳄鱼抡圆了甩出去 */
day20:{ loop:5.5, run(t,s){
  const B=1.7, a=t-B, spinK=span(t,.1,.7)*(1-span(t,B+.2,B+.9)), q=t*9;
  s.glow(0,.25,.40,.12,s.flicker(4),[1,.6,.25]); s.ember(.25,.40,.02,12);
  s.glow(1,.655,.062,.08,.6,[.75,.85,1]);
  s.move(0,.41,.63,.13,.13, Math.cos(q)*.045*spinK, Math.sin(q)*.03*spinK, Math.sin(q)*.12*spinK, 0);
  s.move(1,.76,.55,.17,.46, -.012*Math.sin(q)*spinK, .006*Math.cos(q*2)*spinK, Math.sin(q)*.045*spinK, 0);
  s.move(2,.08,.76,.14,.22, a>0?-.06*Math.exp(-a*1.5):.014*span(t,.2,B), a>0?-.03*spring(a,9,2.5):0, a>0?-.2*Math.exp(-a*2):0, 0);
  s.rate('whirl',spinK*150,()=>{ const w=q+rnd(-.5,0); s.add({u:.52+Math.cos(w)*.20,v:.63+Math.sin(w)*.12,c:pick(['210,240,255','255,255,255','170,220,255']),vx:-Math.sin(w)*300,vy:Math.cos(w)*140,drag:4,r:rnd(4,11),life:.45,add:true}); });
  if(s.hit(B)){ s.flash(.4); s.shake(32); s.ring(.14,.70,{max:.7,life:.7}); s.puff(.13,.70,46,'238,246,255',{speed:760,alpha:.85}); s.shards(.13,.70,20,['#fff','#cfe6ff'],{speed:700}); }
  s.snow(11,{back:true}); s.snow(5);
}},

/* 21 营火：汤在咕嘟，火星往上飘，划过一颗流星 */
day21:{ loop:11, run(t,s){
  const f=s.flicker(1);
  s.dim(.34);
  s.glow(0,.41,.72,.26,f*1.05,[1,.62,.24]); s.glow(1,.41,.70,.07,f,[1,.85,.45]); s.glow(2,.845,.055,.10,.7,[.7,.82,1]);
  s.ember(.41,.70,.045,26); s.steam(.415,.60,9);
  s.warp(0,.41,.74,.09,.10,.014,3,22);
  s.move(0,.34,.33,.16,.30, .006*Math.sin(s.clock*2.2), 0, .025*Math.sin(s.clock*2.2), 0);
  s.move(1,.76,.72,.15,.32, 0, .005*Math.sin(s.clock*1.6), .015*Math.sin(s.clock*3.1), 0);
  s.rate('boil',7,()=>s.add({type:'bubble',u:.415+rnd(-.02,.02),v:.655,c:'255,214,150',vy:rnd(-70,-30),r:rnd(4,9),life:.6}));
  for(const at of [2.8,7.2]) if(s.hit(at)){ const u=at<5?.95:.72; for(let i=0;i<34;i++) s.add({type:'glow',u:u+i*.0042,v:.03-i*.0016,c:'220,235,255',vx:-700,vy:270,r:9-i*.22,life:.95,add:true,back:true,a:1-i/36}); }
  s.snow(8,{back:true,vy:rnd(30,60)});
}},

/* 22 过河：NONO 驮着大家踩水 */
day22:{ loop:5, run(t,s){
  const bob=Math.sin(s.clock*3.4), B=1.3, a=t-B;
  s.move(0,.46,.52,.44,.52, .004*Math.cos(s.clock*1.7), .013*bob + (a>0?.016*spring(a,12,3):0), .012*Math.sin(s.clock*1.7), 0);
  s.move(1,.72,.17,.10,.22, 0, -.012*Math.abs(Math.sin(s.clock*5)), .06*Math.sin(s.clock*3), 0);
  s.warp(0,.08,.80,.22,.28,.030,2.6,14); s.warp(1,.86,.68,.22,.24,.022,2.2,14); s.warp(2,.50,.99,.62,.15,.024,2.4,16);
  s.glow(0,.92,.075,.14,.8+.08*Math.sin(s.clock*2),[1,.92,.7]);
  s.bolt(.4+.4*Math.abs(Math.sin(s.clock*5)));
  const spray=(u,v,n,dir)=>{ for(let i=0;i<n;i++) s.add({u:u+rnd(-.04,.04),v,c:pick(['235,250,255','190,232,245']),vx:rnd(-160,320)*dir,vy:rnd(-780,-180),g:1400,r:rnd(3,10),life:rnd(.6,1.2)}); };
  s.rate('drip',70,()=>spray(pick([.12,.3,.6,.78]),rnd(.82,.95),1,pick([-1,1])));
  if(s.hit(B)){ s.shake(24); spray(.10,.86,90,1); spray(.82,.82,90,-1); s.puff(.12,.84,18,'225,245,255',{speed:520,up:-200}); s.puff(.82,.82,18,'225,245,255',{speed:520,up:-200}); s.bolts(.5,.82,300,7,{spread:true,a0:0,a1:Math.PI,life:.4}); }
  s.snow(10);
}},

/* 23 雪仗：雪球满天飞，最后一个糊在你脸上 */
day23:{ loop:7, run(t,s){
  s.move(0,.50,.95,.14,.13, 0, -.045*bell(t,1.2,2.6)-.03*bell(t,5.2,6.4) + .01);
  s.move(1,.83,.52,.13,.32, 0, -.03*Math.abs(Math.sin(s.clock*4)), .05*Math.sin(s.clock*4), 0);
  s.move(2,.52,.14,.12,.24, 0, -.016*Math.abs(Math.sin(s.clock*3)), .06*Math.sin(s.clock*3), 0);
  s.move(3,.24,.55,.17,.36, -.014*Math.max(0,Math.sin(s.clock*2.6)), 0, -.05*Math.sin(s.clock*2.6), 0);
  s.rate('ball',t<4.6?5:2,()=>{ const left=Math.random()<.5, u=left?rnd(.05,.3):rnd(.7,.95), v=rnd(.45,.85), tu=rnd(.25,.75), tv=rnd(.25,.7), d=rnd(.5,.8), g=1100;
    s.add({type:'ball',u,v,c:'196,218,245',vx:(tu-u)*W/d,vy:((tv-v)*H-.5*g*d*d)/d,g,r:rnd(13,24),life:d,boom:[tu,tv]});
    setTimeout(()=>{ s.puff(tu,tv,8,'244,250,255',{speed:240,alpha:.9}); s.shards(tu,tv,5,['#fff','#dcecff'],{speed:330}); }, d*1000); });
  if(s.hit(4.0)) s.add({type:'ball',u:.6,v:.5,c:'196,218,245',vx:-280,vy:-60,r:12,grow:520,life:.42});
  if(s.hit(4.4)){ s.shake(34); s.flash(.35); }
  s.snow(14,{back:true}); s.snow(6);
},
over(x,t){ /* 糊在镜头上的那一团雪，慢慢往下滑 */
  const a=t-4.4; if(a<0||a>2.4) return;
  x.globalAlpha=Math.min(1,(2.4-a)/1); x.translate(.56*W,.46*H+a*a*34);
  x.fillStyle='#f6fbff'; x.shadowColor='rgba(60,90,130,.45)'; x.shadowBlur=30;
  x.beginPath(); for(let i=0;i<=40;i++){ const q=i/40*TAU, r=170+44*Math.sin(i*2.7)+26*Math.sin(i*5.1); x.lineTo(Math.cos(q)*r*1.15,Math.sin(q)*r*.85); } x.fill();
  for(const [dx,len,w] of [[-90,160,34],[20,240,44],[110,130,28]]){ x.beginPath(); x.roundRect(dx-w/2,60,w,len*Math.min(1,a*.8),w/2); x.fill(); }
  x.shadowBlur=0; x.fillStyle='#e3f0fb'; for(const [dx,dy,r] of [[-230,-80,26],[220,-110,18],[250,90,32],[-200,130,20]]){ x.beginPath(); x.arc(dx,dy,r,0,TAU); x.fill(); }
}},

/* 24 平安夜：一盏一盏亮上去，最后点亮树顶的星 */
day24:{ loop:11, par:.45, run(t,s){
  const B=3.6, lit=span(t,B,B+.5);
  s.dim(.56*(1-lit)*(1-span(t,10.4,11))+.56*span(t,10.4,11));
  s.glow(0,.36,.075,.05+.11*lit,lit*(.7+.12*Math.sin(s.clock*5)),[1,.86,.45]);
  s.glow(1,.56,.14,.08,s.flicker(1)*.8); s.glow(2,.57,.66,.09,s.flicker(2)*.8);
  s.glow(3,.36,.42,.17,.12+span(t,.4,B)*.22,[1,.75,.4]);
  const lights=[[.40,.66],[.33,.63],[.44,.57],[.36,.55],[.30,.52],[.42,.49],[.35,.45],[.39,.40],[.32,.39],[.37,.34],[.40,.30],[.34,.27],[.37,.22],[.36,.17]];
  const cols=['255,110,90','255,214,110','130,220,255','150,255,150'];
  lights.forEach(([u,v],i)=>{ if(s.hit(.5+i*.2)){ s.sparkle(u,v,{r:34,life:.7}); s.add({u,v,c:cols[i%4],r:22,life:.5,add:true}); }
    if(t>.5+i*.2) s.rate('l'+i,3,()=>s.add({u,v,c:cols[(i+(s.clock*2|0))%4],r:rnd(9,13),life:.5,add:true,a:.95})); });
  if(s.hit(B)){ s.flash(.6,[1,.9,.62]); s.ring(.36,.075,{max:1.1,life:1.2}); s.sparks(.36,.075,80,['255,230,130','255,255,220'],{speed:820,g:120}); }
  s.twinkle(lit*7,.12,.02,.60,.5);
  s.steam(.73,.33,4); s.snow(13,{back:true});
},
over(x,t,s){ const a=span(t,3.6,4.3)*(1-span(t,9,11)); if(a<=0) return;
  x.globalCompositeOperation='lighter'; x.translate(.36*W,.075*H); x.rotate(s.clock*.35);
  for(let i=0;i<12;i++){ x.rotate(TAU/12); const g=x.createLinearGradient(0,0,360,0); g.addColorStop(0,`rgba(255,220,140,${.26*a})`); g.addColorStop(1,'rgba(255,220,140,0)'); x.fillStyle=g; x.beginPath(); x.moveTo(0,0); x.lineTo(360,i%2?-9:-24); x.lineTo(360,i%2?9:24); x.fill(); }
}},

/* 25 圣诞早晨：门外的光照进来，拆开惊喜 */
day25:{ loop:9, run(t,s){
  const B=1.2;
  s.glow(0,.06,.11,.11,s.flicker(1)*.85); s.glow(1,.93,.24,.22,.45+.1*Math.sin(s.clock*1.4),[1,.93,.75]);
  s.steam(.48,.17,8); s.steam(.40,.19,4);
  s.move(0,.32,.28,.22,.34, 0, .008*Math.abs(Math.sin(s.clock*6))*bell(t,1,4), .02*Math.sin(s.clock*3), 0);
  s.move(1,.60,.48,.13,.32, 0, -.018*Math.abs(spring(t-B,10,2.2)), .03*Math.sin(s.clock*2), 0);
  s.move(2,.77,.55,.15,.38, 0, -.022*Math.abs(spring(t-B-.15,10,2.2)));
  if(s.hit(B)){ s.flash(.35,[1,.92,.7]); for(const [u,d] of [[.2,1],[.55,0],[.86,-1]]) for(let i=0;i<46;i++) s.add({type:'petal',u,v:.55,c:pick(['214,66,50','60,140,90','250,200,70','250,245,230']),vx:rnd(-420,420)+d*200,vy:rnd(-1050,-350),g:760,drag:1.3,r:rnd(9,17),life:rnd(2,3.6),vr:rnd(-7,7),sway:50}); }
  s.twinkle(6,.3,.02,.72,.22); s.snow(16,{u:rnd(.84,.99),v:rnd(0,.05),vx:-15,life:3,back:true});
},
over(x,t,s){ x.globalCompositeOperation='lighter';
  for(let i=0;i<3;i++){ const a=.11+.05*Math.sin(s.clock*1.2+i*2); const g=x.createLinearGradient(.95*W,.1*H,.45*W,.85*H); g.addColorStop(0,`rgba(255,232,170,${a*1.8})`); g.addColorStop(1,'rgba(255,232,170,0)'); x.fillStyle=g;
    x.beginPath(); x.moveTo((.86+i*.03)*W,0); x.lineTo((.89+i*.04)*W,.05*H); x.lineTo((.50+i*.14)*W,H); x.lineTo((.40+i*.14)*W,H); x.fill(); }
}},

/* 26 雪崩：雪浪从右上角压下来 */
day26:{ loop:7.5, run(t,s){
  const roar=span(t,.3,1.4)*(1-span(t,4.2,5.6));
  s.shake(roar*17);
  s.warp(0,.72,.18,.42,.34,.012+.04*roar,3.2,9);
  s.move(0,.18,.28,.19,.30, -.02*roar+.004*Math.sin(s.clock*31)*roar, .02*roar, -.06*roar, 0);
  s.move(1,.62,.66,.09,.20, .012*Math.sin(s.clock*23)*roar, .012*Math.sin(s.clock*17)*roar, .1*Math.sin(s.clock*7)*roar, 0);
  s.move(2,.82,.70,.14,.25, -.018*roar+.006*Math.sin(s.clock*27)*roar, 0, -.05*roar, 0);
  s.rate('wave',roar*70,()=>s.add({type:'puff',u:rnd(.55,1.15),v:rnd(-.15,.15),c:pick(['255,255,255','222,238,252','196,220,245']),vx:-rnd(380,900),vy:rnd(240,620),r:rnd(24,60),grow:rnd(40,110),life:rnd(.8,1.6),a:.7,back:Math.random()<.7}));
  s.rate('chunk',roar*40,()=>s.add({type:'shard',u:rnd(.4,1.1),v:-.05,c:pick(['#fff','#d6eaff','#a9cdf0']),vx:-rnd(300,900),vy:rnd(350,800),g:300,r:rnd(8,26),life:1.4,rot:rnd(0,6),vr:rnd(-8,8)}));
  s.rate('wind',18+roar*60,()=>s.add({type:'line',u:rnd(.2,1.3),v:rnd(-.1,.9),vx:-rnd(1500,2400),vy:rnd(500,800),len:rnd(20,60),r:rnd(2,4),life:.6,a:.7,rot:0}));
  if(s.hit(3.4)){ s.flash(.8,[.92,.96,1]); s.shake(36); }
  s.snow(10);
}},

/* 27 冰谷：NONO 掌心里的那点温度 */
day27:{ loop:9, run(t,s){
  const beat=Math.max(0,spring((s.clock%1.6),9,6))+.7*Math.max(0,spring((s.clock%1.6)-.28,9,6));
  const open=span(t,2.6,4)*(1-span(t,7.5,9));
  s.dim(.3);
  s.glow(0,.50,.48,.11+.03*beat+.07*open,.55+beat*.8+open*.5,[1,.74,.36]);
  s.glow(1,.66,.08,.2,.5,[.7,.88,1]);
  s.move(0,.45,.45,.30,.50, 0, 0, 0, .014*Math.sin(s.clock*1.5));
  s.bolt(beat*.9);
  if((s.clock%1.6)<frameDt(s)) s.ring(.50,.48,{max:.34,life:1.1,k:.35});
  s.rate('warm',8+open*34,()=>s.add({u:.50+rnd(-.04,.04),v:.49,c:pick(['255,208,110','255,236,176']),vx:rnd(-60,60),vy:rnd(-130,-30),r:rnd(3,8),life:rnd(1.2,2.8),add:true,sway:70}));
  if(open>0){ const q=s.clock*2.2; s.rate('spirit',60*open,()=>s.add({u:.50+Math.cos(q)*.10*open,v:.48-.26*open+Math.sin(q*2)*.05,c:'255,232,150',r:12,life:.7,add:true})); }
  s.rate('breath',t%3<.8?16:0,()=>s.add({type:'puff',u:.50,v:.30,c:'225,240,255',vx:rnd(40,100),vy:rnd(-30,10),r:9,grow:26,life:1.3,a:.4}));
  s.rate('ice',7,()=>s.add({type:'star',u:rnd(0,1),v:rnd(-.05,.3),c:'205,236,255',vy:rnd(40,90),r:rnd(7,14),life:rnd(2,4),sway:24,vr:rnd(-1,1),add:true}));
  s.snow(7,{back:true,vy:rnd(30,60)});
}},

/* 28 风口：康康在悬崖上，忽然看见远处一点光 */
day28:{ loop:9, run(t,s){
  const gust=.55+.45*Math.max(bell(t,1,3.4),bell(t,5,6.6));
  s.warp(0,.13,.36,.19,.28,.038*gust,4.2,11); s.warp(1,.19,.11,.20,.13,.034*gust,5.5,13);
  s.move(0,.37,.24,.11,.17, -.006*gust*Math.sin(s.clock*9), 0, .045*gust*Math.sin(s.clock*7), 0);
  s.shake(gust>.75?3.5:0);
  s.rate('gale',70*gust,()=>s.add({type:'line',u:rnd(.4,1.4),v:rnd(-.1,.9),vx:-rnd(1700,3000),vy:rnd(200,420),len:rnd(24,70),r:rnd(1.5,4),life:.75,a:.75,back:Math.random()<.6}));
  s.rate('mist',6*gust,()=>s.add({type:'puff',u:1.1,v:rnd(.35,.95),c:'215,228,242',vx:-rnd(420,700),vy:rnd(-30,60),r:rnd(50,90),grow:40,life:2.6,a:.34,back:true}));
  const see=span(t,4.4,5)*(1-span(t,8,9));
  s.glow(0,.66,.26,.03+.07*see,.35+see*1.4,[1,.82,.4]); s.dim(.22*see);
  if(s.hit(4.6)){ s.sparkle(.66,.26,{r:110,life:1.6}); s.ring(.66,.26,{max:.5,life:1.4,k:.5}); }
  s.twinkle(see*10,.60,.18,.73,.34);
  s.snow(12,{vx:-260,vy:rnd(100,200),u:rnd(.2,1.5)});
}},

/* 29 机关室：齿轮一格一格咬上，光顺着金线跑过去 */
day29:{ loop:9.5, run(t,s){
  const step=a=>ease((t-a)/.22)+spring(t-a-.22,30,9)*.12;
  s.spin(.472,.607,.072, (step(1)+step(1.8)+step(2.6))*.52 + span(t,3.6,7)*4.2);
  s.glow(0,.95,.655,.10,s.flicker(2),[1,.62,.25]); s.ember(.95,.64,.012,10);
  s.glow(1,.472,.607,.09,.15+span(t,3.4,4)*.3*(1-span(t,8,9.5)),[1,.82,.4]);
  [1,1.8,2.6].forEach((at,i)=>{ if(s.hit(at)){ s.shake(9); s.sparks(.472,.607,22,'255,220,130',{speed:520}); } });
  const k=span(t,3.6,4.9);
  if(t>3.6&&t<5) s.rate('beam',140,()=>s.add({u:.50+(.475)*k+rnd(-.006,.006),v:.625-.20*k+rnd(-.008,.008),c:pick(['255,226,140','255,255,230']),vx:rnd(-40,40),vy:rnd(-40,40),r:rnd(5,13),life:.6,add:true}));
  if(t>4.9&&t<8) s.rate('beam2',26,()=>{ const q=Math.random(); s.sparkle(.50+.475*q,.625-.20*q,{r:rnd(8,18),life:.5}); });
  if(s.hit(4.9)){ s.flash(.4,[1,.85,.5]); s.ring(.90,.43,{max:.8}); }
  const wake=span(t,4.9,5.6)*(1-span(t,8,9.3));
  s.glow(2,.755,.20,.14,wake*(.8+.2*Math.sin(s.clock*4)),[1,.45,.2]);
  s.warp(0,.77,.20,.17,.24,.012*wake,1.2,9);
  s.move(0,.23,.46,.15,.40, 0, -.014*Math.abs(spring(t-5.2,11,3)), .012*Math.sin(s.clock*1.4), 0);
  s.twinkle(3,.35,.1,.95,.9);
}},

/* 30 年兽：烟花炸开，它先吼一声，然后散成漫天花瓣 */
day30:{ loop:8, par:.45, run(t,s){
  const cols=['255,120,100','255,214,120','255,170,200','170,210,255'];
  s.rate('fw',1.5,()=>s.firework(rnd(.05,.50),rnd(.06,.28),pick(cols),{back:true,speed:rnd(240,400)}));
  if(s.hit(.2)) s.firework(.15,.09,cols[0],{speed:420}); if(s.hit(.55)) s.firework(.40,.09,cols[1],{speed:420});
  const roar=bell(t,1.6,3.2);
  s.move(0,.26,.38,.17,.38, .004*Math.sin(s.clock*50)*roar, 0, .012*Math.sin(s.clock*38)*roar, .09*roar);
  s.move(1,.80,.20,.14,.26, 0, .006*Math.sin(s.clock*2), .02*Math.sin(s.clock*1.6), 0);
  s.warp(0,.27,.42,.17,.36,.010+.022*roar,2.4,12); s.warp(1,.82,.80,.19,.24,.022,1.8,10);
  s.glow(0,.27,.34,.2,roar*.9,[1,.35,.2]); s.glow(1,.52,.58,.07,s.flicker(3)*.8);
  if(s.hit(1.7)){ s.shake(30); s.ring(.27,.36,{max:.8,life:.9}); }
  s.shake(roar*9);
  for(let i=0;i<9;i++) if(s.hit(3.4+i*.13)){ const u=rnd(.04,.55), v=rnd(.82,.96); s.flash(.12); s.sparks(u,v,26,['255,220,120','255,110,80'],{speed:620}); s.shards(u,v,8,['#c8321f','#e8a33a'],{speed:420}); }
  s.rate('petal',t>4.6?60:8,()=>s.add({type:'petal',u:t>4.6?rnd(.15,.45):rnd(.68,.95),v:t>4.6?rnd(.2,.55):rnd(.7,.95),c:pick(['230,74,44','255,140,60','250,190,80']),vx:rnd(60,420),vy:rnd(-300,40),g:90,drag:.5,r:rnd(9,18),life:rnd(1.6,3),vr:rnd(-5,5),sway:80}));
  s.snow(7,{back:true});
}},

/* 31 跨年夜：四个挤在一起等零点 */
day31:{ loop:12, run(t,s){
  const f=s.flicker(1);
  s.dim(.3);
  s.glow(0,.578,.81,.17+.012*Math.sin(s.clock*3),f*1.1,[1,.68,.28]); s.glow(1,.162,.092,.11,.8,[.85,.9,1]);
  s.ember(.578,.80,.01,4); s.steam(.66,.36,2.5);
  s.move(0,.57,.50,.27,.40, 0, 0, .004*Math.sin(s.clock*.9), .008*Math.sin(s.clock*1.3));
  /* 脚边的信物一件接一件闪一下 */
  for(let i=0;i<11;i++) if(s.hit(1.2+i*.32)) s.sparkle(.34+i*.042+rnd(-.01,.01),.915+Math.sin(i*2)*.018,{r:44,life:.9});
  for(const at of [2,6.4,9.6]) if(s.hit(at)){ const u=rnd(.5,.98), v=rnd(.02,.14); for(let i=0;i<34;i++) s.add({type:'glow',u:u+i*.0042,v:v-i*.0016,c:'220,235,255',vx:-760,vy:290,r:9-i*.22,life:1,add:true,back:true,a:1-i/36}); }
  s.twinkle(7,0,0,1,.3,{back:true,r:rnd(7,16),c:'215,232,255'});
  s.snow(9,{back:true,vy:rnd(30,60)}); s.snow(3,{vy:rnd(30,60)});
}},

/* 零点：玉羊神醒了 */
newyear:{ loop:0, run(t,s){
  s.glow(0,.30,.30,.24,.5+.18*Math.sin(s.clock*1.2),[1,.82,.45]);
  s.move(0,.26,.40,.30,.48, 0, .006*Math.sin(s.clock*1.1), .008*Math.sin(s.clock*.8), .012*Math.sin(s.clock*1.1));
  s.warp(0,.12,.72,.28,.32,.012,.5,8);
  s.rate('dust',34,()=>s.add({u:rnd(0,.62),v:rnd(.35,.95),c:pick(['255,214,120','255,242,196']),vx:rnd(10,90),vy:rnd(-110,-30),r:rnd(2.5,7),life:rnd(1.8,4),add:true,sway:50}));
  s.twinkle(12,.04,.18,.52,.72);
  s.rate('fw',.8,()=>s.firework(rnd(.55,.98),rnd(.05,.22),pick(['255,214,120','255,140,110','190,170,255']),{back:true,speed:rnd(200,320)}));
  s.snow(9,{back:true});
}},
};
function frameDt(){ return 1/55; }

window.Live = { create, SCENES };
})();

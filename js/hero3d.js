(function () {
  'use strict';

  var canvas = document.getElementById('hero3d');
  if (!canvas) return;

  var gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
  });
  if (!gl) return;

  // ---------------------------------------------------------------- shaders --

  var VERT =
    'attribute vec2 aPos;varying vec2 vUv;' +
    'void main(){vUv=aPos*0.5+0.5;gl_Position=vec4(aPos,0.0,1.0);}';

  var SCENE = [
    'precision highp float;',
    'uniform vec2 uRes;',
    'uniform float uTime;',
    'uniform vec2 uHover;',

    // Camera
    'const vec3 CAM_BASE = vec3(2.1523632, 2.1121961, 2.3081874);',
    'const vec3 CR_BASE = vec3(0.70710678, 0.0, -0.70710678);',
    'const vec3 CU_BASE = vec3(-0.40824829, 0.81649658, -0.40824829);',
    'const vec3 CF_BASE = vec3(-0.57735027);',
    'const float TAN_HALF_FOV = 0.41421356;',

    // "Cube 2"
    'const vec3 SLAB_C = vec3(0.0, 0.08046, 0.42503);',
    'const vec3 SLAB_H = vec3(0.73025, 0.1309, 0.7131);',
    'const vec3 SLAB_SCALE = vec3(7.7760576, 1.298083, 1.4136498);',
    'const float SLAB_R = 0.015;',

    // "Ellipse 2"
    'const vec3 SUN_C = vec3(-0.01668, 0.30436, -0.44472);',
    'const float SUN_R = 0.5;',
    'const float SUN_HT = 0.0667;',

    // --- Spline noise & FBM functions ---
    'vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}',
    'vec4 perm(vec4 x){return mod289(((x*34.0)+1.0)*x);}',
    'float vnoise(vec3 p){',
    '  vec3 a=floor(p);',
    '  vec3 d=p-a;d=d*d*(3.0-2.0*d);',
    '  vec4 b=a.xxyy+vec4(0.0,1.0,0.0,1.0);',
    '  vec4 k1=perm(b.xyxy);',
    '  vec4 k2=perm(k1.xyxy+b.zzww);',
    '  vec4 c=k2+a.zzzz;',
    '  vec4 k3=perm(c);',
    '  vec4 k4=perm(c+1.0);',
    '  vec4 o1=fract(k3*(1.0/41.0));',
    '  vec4 o2=fract(k4*(1.0/41.0));',
    '  vec4 o3=o2*d.z+o1*(1.0-d.z);',
    '  vec2 o4=o3.yw*d.x+o3.xz*(1.0-d.x);',
    '  return o4.y*d.y+o4.x*(1.0-d.y);',
    '}',

    'float fbm(vec3 x){',
    '  float v=0.0,a=0.5;',
    '  vec3 shift=vec3(100.0);',
    '  for(int i=0;i<5;i++){',
    '    v+=a*vnoise(x);',
    '    x=x*2.0+shift;',
    '    a*=0.5;',
    '  }',
    '  return v;',
    '}',

    // --- Spline blend modes ---
    'vec3 spe_multiplyBlend(vec3 a,vec3 b,float alpha){return mix(a,a*b,alpha);}',
    'vec3 spe_overlayBlend(vec3 a,vec3 b,float alpha){',
    '  vec3 tmp=mix(1.0-2.0*(1.0-a)*(1.0-b),2.0*a*b,step(a,vec3(0.5)));',
    '  return clamp(mix(a,tmp,alpha),0.0,1.0);',
    '}',

    'float pingpong(float t,float period){float x=fract(t/(2.0*period))*2.0;return x<1.0?x:2.0-x;}',

    'vec4 evalWaterNoise(vec3 localPos,float kc){',
    '  vec3 st=localPos/200.0;', 
    '  float move=mix(0.0,8.0,kc);',
    '  vec2 fA=vec2(1.7,mix(9.2,9.32,kc));',
    '  vec2 fB=vec2(8.3,2.8);',
    '  float q0=fbm(st);',
    '  float q1=fbm(st+vec3(1.0));',
    '  vec3 q=vec3(q0,q1,q1);',
    '  vec3 r=vec3(',
    '    fbm(st+q+vec3(fA,1.0)+move),',
    '    fbm(st+q+vec3(fB,1.0)+move),',
    '    fbm(st*q)',
    '  );',
    '  float f=fbm(st+r);',
    '  vec4 cA=vec4(0.074,1.0,0.85,0.80);',
    '  vec4 cB=vec4(0.100,1.0,0.78,0.83);',
    '  vec4 cC=mix(vec4(1.0,0.23,0.0,0.77),vec4(1.0,1.0,1.0,1.0),kc);',
    '  vec4 cD=mix(vec4(1.0,1.0,1.0,0.81),vec4(1.0,0.23,0.0,0.81),kc);',
    '  vec4 col=mix(cA,cB,clamp(f*f*4.0,0.0,1.0));',
    '  col=mix(col,cC,clamp(length(q),0.0,1.0));',
    '  col=mix(col,cD,clamp(abs(r.x),0.0,1.0));',
    '  return clamp(col,0.0,1.0);',
    '}',

    // Wave displacement field match Cube 2 displace layer (scale=4, intensity=8)
    'float waterDisp(vec3 localPos,float kc){',
    '  vec3 off=vec3(12.0)*kc;',
    '  float mov=mix(1.0,28.0,kc)*0.1;',
    '  vec3 q=(localPos+off)*0.004+mov;',
    '  return (vnoise(q)*2.0-1.0)*0.009;',
    '}',

    'float sdWaterSlab(vec3 lp,vec3 h,float kc){',
    '  vec3 localPos=(lp/SLAB_SCALE)*1000.0;',
    '  float disp=waterDisp(localPos,kc);',
    '  vec3 q=abs(lp)-(h-vec3(SLAB_R));',
    '  return length(max(q,0.0))+min(max(q.x,max(q.y,q.z)),0.0)-SLAB_R-disp;',
    '}',

    'vec3 calcSlabNormal(vec3 lp,vec3 h,float kc){',
    '  vec2 e=vec2(0.0025,0.0);',
    '  return normalize(vec3(',
    '    sdWaterSlab(lp+e.xyy,h,kc)-sdWaterSlab(lp-e.xyy,h,kc),',
    '    sdWaterSlab(lp+e.yxy,h,kc)-sdWaterSlab(lp-e.yxy,h,kc),',
    '    sdWaterSlab(lp+e.yyx,h,kc)-sdWaterSlab(lp-e.yyx,h,kc)',
    '  ));',
    '}',

    'bool hitBoxBounds(vec3 ro,vec3 rd,vec3 c,vec3 h){',
    '  vec3 oc=ro-c;',
    '  vec3 m=rd/max(rd*rd,vec3(1e-12));',
    '  vec3 n0=m*oc;',
    '  vec3 k=abs(m)*h;',
    '  vec3 t1=-n0-k;vec3 t2=-n0+k;',
    '  float tN=max(max(t1.x,t1.y),t1.z);',
    '  float tF=min(min(t2.x,t2.y),t2.z);',
    '  return tN<tF&&tF>0.0;',
    '}',

    'bool hitSunBounds(vec3 ro,vec3 rd,float pad){',
    '  float R=SUN_R+pad;',
    '  float zf=SUN_C.z+SUN_HT+pad,zb=SUN_C.z-SUN_HT-pad;',
    '  float tc=(zf-ro.z)/rd.z;',
    '  if(tc>0.0){vec2 dq=ro.xy+rd.xy*tc-SUN_C.xy;if(dot(dq,dq)<R*R)return true;}',
    '  vec2 o2=ro.xy-SUN_C.xy;',
    '  float a=dot(rd.xy,rd.xy),b=dot(o2,rd.xy),cc=dot(o2,o2)-R*R;',
    '  float d=b*b-a*cc;',
    '  if(d>0.0){',
    '    float s=sqrt(d);',
    '    float t0=(-b-s)/a,t1=(-b+s)/a;',
    '    float z0=ro.z+rd.z*t0,z1=ro.z+rd.z*t1;',
    '    if(t1>0.0&&max(min(z0,z1),zb)<min(max(z0,z1),zf))return true;',
    '  }',
    '  return false;',
    '}',

    'vec3 calcLambertLight(vec3 p,vec3 n){',

    '  vec3 irr=vec3(1.0,0.0,0.396)*0.72;',
    '  vec3 lDir=normalize(vec3(1.3207,0.9557,1.3149));',
    '  irr+=vec3(1.0)*max(dot(n,lDir),0.0)*1.219;',
    '  vec3 pl1=vec3(0.0,0.2456,-0.5114)-p;',
    '  float d1=length(pl1);',
    '  float att1=pow(clamp(1.0-d1/2.0,0.0,1.0),1.0)/(max(d1,0.15));',
    '  irr+=vec3(1.0)*max(dot(n,pl1/max(d1,1e-4)),0.0)*att1*0.45;',

    '  vec3 pl2=vec3(0.0,0.3738,-0.4014)-p;',
    '  float d2=length(pl2);',
    '  float att2=clamp(1.0-d2/7.277,0.0,1.0)/(0.5+d2*1.4);',
    '  irr+=vec3(1.0,0.294,0.0)*max(dot(n,pl2/max(d2,1e-4)),0.0)*att2*2.2;',
    '  return irr;',
    '}',

    'vec4 shadeRay(vec3 ro,vec3 rd,float kc,float ks,bool hasCache,vec4 cachedNoise,out bool nearEdge,out vec4 outNoise,out bool computedNoise){',
    '  nearEdge=false;',
    '  outNoise=cachedNoise;',
    '  computedNoise=hasCache;',

    '  vec3 h=SLAB_H;',
    '  vec3 c=SLAB_C;',
    '  vec3 hPad=h+vec3(0.015);',

    '  vec3 oc=ro-c;',
    '  vec3 m=rd/max(rd*rd,vec3(1e-12));',
    '  vec3 n0=m*oc;',
    '  vec3 k=abs(m)*hPad;',
    '  vec3 t1=-n0-k;vec3 t2=-n0+k;',
    '  float tN=max(max(t1.x,t1.y),t1.z);',
    '  float tF=min(min(t2.x,t2.y),t2.z);',
    '  float tSlab=1e9;',
    '  vec3 nSlab=vec3(0.0,1.0,0.0);',
    '  if(tN<tF&&tF>0.0){',
    '    float ts=max(tN,0.0);',
    '    float d=1e9;',
    '    for(int i=0;i<24;i++){',
    '      d=sdWaterSlab(ro+rd*ts-c,h,kc);',
    '      ts+=d*0.9;',
    '      if(d<0.0003||ts>tF)break;',
    '    }',
    '    if(d<0.0014&&ts<=tF+0.002){',
    '      tSlab=ts;',
    '      nSlab=calcSlabNormal(ro+rd*ts-c,h,kc);',
    '    }',
    '  }',

    // sun
    '  float zf=SUN_C.z+SUN_HT,zb=SUN_C.z-SUN_HT;',
    '  float tSun=1e9;float sunCap=0.0;',
    '  float tc=(zf-ro.z)/rd.z;',
    '  vec2 dq=ro.xy+rd.xy*tc-SUN_C.xy;',
    '  if(tc>0.0&&dot(dq,dq)<SUN_R*SUN_R){tSun=tc;sunCap=1.0;}',
    '  else{',
    '    vec2 o2=ro.xy-SUN_C.xy;',
    '    float a=dot(rd.xy,rd.xy),b=dot(o2,rd.xy),cc=dot(o2,o2)-SUN_R*SUN_R;',
    '    float d=b*b-a*cc;',
    '    if(d>0.0){',
    '      float ts=(-b-sqrt(d))/a;float z=ro.z+rd.z*ts;',
    '      if(ts>0.0&&z>zb&&z<zf){tSun=ts;}',
    '    }',
    '  }',

    '  vec3 col=vec3(0.0);float alpha=0.0;',

    '  if(tSlab<tSun){',
    '    vec3 p=ro+rd*tSlab;',
    '    vec3 lp=p-c;',
    '    vec3 q=h-abs(lp);',
    '    float edgeD=min(max(q.x,q.y),min(max(q.y,q.z),max(q.z,q.x)));',
    '    if(edgeD<0.065)nearEdge=true;',

    // Layer 1
    '    col=vec3(0.0,0.57,1.0);',
    '    float accumA=0.8;',

    // Layer 2
    '    vec4 nCol=cachedNoise;',
    '    if(!hasCache){',
    '      vec3 localPos=(lp/SLAB_SCALE)*1000.0;',
    '      nCol=evalWaterNoise(localPos,kc);',
    '      outNoise=nCol;',
    '      computedNoise=true;',
    '    }',
    '    float lA=0.8*nCol.a;',
    '    float cA=lA/clamp(lA+accumA,1e-5,1.0);',
    '    accumA+=(1.0-accumA)*lA;',
    '    col=spe_overlayBlend(col,nCol.rgb,cA);',

    // Layer 3
    '    vec3 transRGB=vec3(0.0);',
    '    if(rd.z<-1e-4){',
    '      float ior=mix(8.0,80.0,kc);',
    '      float blurW=mix(0.11,0.16,kc);',

    '      vec3 rrd=normalize(rd-nSlab*(0.06/sqrt(ior)));',
    '      float tp=(zf-ro.z)/rrd.z;',
    '      if(tp>tSlab){',
    '        vec2 sd=ro.xy+rrd.xy*tp-SUN_C.xy;',
    '        float r=length(sd);',
    '        float sunCov=smoothstep(SUN_R+blurW*0.75,SUN_R-blurW,r);',
    '        vec3 sunT=vec3(1.0,0.88,0.68)*1.35;',
    '        transRGB=sunT*sunCov;',
    '      }',
    '    }',
    '    lA=0.66;',
    '    cA=lA/clamp(lA+accumA,1e-5,1.0);',
    '    accumA+=(1.0-accumA)*lA;',
    '    col=spe_overlayBlend(col,clamp(transRGB,0.0,1.0),cA);',

    // Layer 4
    '    float fr=0.1+0.6*pow(abs(1.0+dot(rd,nSlab)),4.0);',
    '    lA=clamp(fr,0.0,1.0)*0.8;',
    '    cA=lA/clamp(lA+accumA,1e-5,1.0);',
    '    accumA+=(1.0-accumA)*lA;',
    '    col=spe_overlayBlend(col,vec3(1.0),cA);',

    // Layer 5
    '    vec3 irr=calcLambertLight(p,nSlab);',
    '    vec3 lit=col*irr;',
    '    col=spe_multiplyBlend(col,lit,0.4);',

    '    col=pow(clamp(col,0.0,1.0),vec3(1.0/2.2));',
    '    float sideW=clamp(max(nSlab.x,0.0)+max(nSlab.z,0.0),0.0,1.0);',
    '    col.g=clamp(col.g+sideW*0.09,0.0,1.0);',
    '    col.r=0.0;',

    '    if(transRGB.r>0.01){',
    '      float gAmt=clamp(transRGB.r*0.78,0.0,1.0);',
    '      float topMask=smoothstep(0.15,0.75,max(nSlab.y,0.0));',
    '      col=mix(col,vec3(1.0,0.86,0.99),gAmt*0.92*topMask);',
    '    }',
    '    alpha=1.0;',
    '  }else if(tSun<1e8){',
    '    vec3 p=ro+rd*tSun;',
    '    if(sunCap>0.5){',
    '      float r=length(p.xy-SUN_C.xy);',
    '      if(r>SUN_R-0.05)nearEdge=true;',
    // Ellipse 2
    '      float nearD=mix(0.065,0.0,ks);',
    '      float farD=mix(0.456,0.511,ks);',
    '      float u=clamp((r-nearD)/max(farD-nearD,0.01),0.0,1.0);',
    '      float s1=mix(0.5704,0.8321,ks);',
    '      vec3 c0=vec3(0.973,0.626,0.130);',
    '      vec3 c1=vec3(0.973,0.690,0.173);',
    '      vec3 c2=vec3(0.969,0.843,0.275);',
    '      vec3 dCol=u<s1?mix(c0,c1,smoothstep(0.0,s1,u)):mix(c1,c2,smoothstep(s1,1.0,u));',
    
    '      vec3 nSun=vec3(0.0,0.0,1.0);',
    '      vec3 irr=calcLambertLight(p,nSun);',
    '      vec3 lit=dCol*irr+vec3(0.852,0.632,0.257)*0.48;',
    '      col=spe_multiplyBlend(dCol,lit,0.72);',

    '      col=vec3(1.0,clamp(col.g*0.97,0.63,0.76),0.0);',
    // outline
    '      col=mix(col,vec3(1.0,0.98,0.92),0.92*smoothstep(SUN_R-0.015,SUN_R-0.005,r));',
    '    }else{',
    '      nearEdge=true;',
    '      col=vec3(1.0,0.78,0.16);',
    '      float dz=min(zf-p.z,p.z-zb);',
    '      col=mix(col,vec3(1.0,1.0,1.0),0.95*smoothstep(0.014,0.004,dz));',
    '    }',
    '    if(!nearEdge&&hitBoxBounds(ro,rd,c,hPad+vec3(0.045)))nearEdge=true;',
    '    alpha=1.0;',
    '  }else{',
    '    if(hitBoxBounds(ro,rd,c,hPad+vec3(0.045))||hitSunBounds(ro,rd,0.045))nearEdge=true;',
    '  }',
    '  return vec4(clamp(col,0.0,1.0)*alpha,alpha);',
    '}',

    'void main(){',
    '  float aspect=uRes.x/uRes.y;',
    '  vec3 ro=CAM_BASE+CR_BASE*(uHover.x*0.09)+CU_BASE*(uHover.y*0.09);',
    '  vec3 cf=normalize(CF_BASE+CR_BASE*(-uHover.x*0.022)+CU_BASE*(-uHover.y*0.022));',
    '  vec3 cr=normalize(cross(cf,vec3(0.0,1.0,0.0)));',
    '  vec3 cu=cross(cr,cf);',

    // Cube 2 12s linear ping-pong, Ellipse 2 8s eased ping-pong
    '  float t=uTime;',
    '  float kc=pingpong(t,12.0);',
    '  float ks=pingpong(t,8.0);ks=ks*ks*(3.0-2.0*ks);',

    '  vec2 ndc=gl_FragCoord.xy/uRes*2.0-1.0;',
    '  vec3 rd=normalize(cf+cr*(ndc.x*TAN_HALF_FOV*aspect)+cu*(ndc.y*TAN_HALF_FOV));',
    '  bool nearEdge=false,hasNoise=false;',
    '  vec4 cachedNoise=vec4(0.0);',
    '  vec4 res=shadeRay(ro,rd,kc,ks,false,cachedNoise,nearEdge,cachedNoise,hasNoise);',

    '  if(nearEdge){',
    '    vec4 acc=vec4(0.0);',
    '    vec2 o[8];',
    '    o[0]=vec2(-0.4375,-0.0625);o[1]=vec2(-0.3125,-0.3125);',
    '    o[2]=vec2(-0.1875, 0.1875);o[3]=vec2(-0.0625,-0.4375);',
    '    o[4]=vec2( 0.0625, 0.3125);o[5]=vec2( 0.1875,-0.1875);',
    '    o[6]=vec2( 0.3125, 0.4375);o[7]=vec2( 0.4375, 0.0625);',
    '    bool d1,d2;vec4 dn;',
    '    for(int i=0;i<8;i++){',
    '      vec2 sNdc=(gl_FragCoord.xy+o[i])/uRes*2.0-1.0;',
    '      vec3 sRd=normalize(cf+cr*(sNdc.x*TAN_HALF_FOV*aspect)+cu*(sNdc.y*TAN_HALF_FOV));',
    '      acc+=shadeRay(ro,sRd,kc,ks,hasNoise,cachedNoise,d1,dn,d2);',
    '    }',
    '    res=acc*0.125;',
    '  }',
    '  gl_FragColor=res;',
    '}',
  ].join('\n');


  var CHROMA = [
    'precision mediump float;',
    'uniform sampler2D uScene;uniform vec2 uOff;varying vec2 vUv;',
    'void main(){',
    '  vec4 c=texture2D(uScene,vUv);',
    '  vec2 ra=texture2D(uScene,vUv+uOff).ra;',
    '  vec2 ba=texture2D(uScene,vUv-uOff).ba;',
    '  vec4 ca=vec4(ra.x,c.g,ba.x,max(max(ra.y,ba.y),c.a));',
    '  vec4 outC=mix(c,ca,0.7);',
    '  outC.rgb=min(outC.rgb,vec3(outC.a));',
    '  gl_FragColor=outC;',
    '}',
  ].join('\n');


  var PREFILTER = [
    'precision mediump float;',
    'uniform sampler2D uTex;uniform vec2 uTexel;varying vec2 vUv;',
    'void main(){',
    '  vec4 s=texture2D(uTex,vUv+uTexel*vec2(-1.0,-1.0))+texture2D(uTex,vUv+uTexel*vec2(1.0,-1.0))',
    '       +texture2D(uTex,vUv+uTexel*vec2(-1.0,1.0))+texture2D(uTex,vUv+uTexel*vec2(1.0,1.0));',
    '  s*=0.25;',
    '  float l=dot(s.rgb,vec3(0.2126,0.7152,0.0722));',
    '  float k=smoothstep(0.199,0.199+0.323,l);',
    '  gl_FragColor=vec4(s.rgb*k,s.a*k);',
    '}',
  ].join('\n');

  var BLUR = [
    'precision mediump float;',
    'uniform sampler2D uTex;uniform vec2 uDir;varying vec2 vUv;',
    'void main(){',
    '  vec4 s=texture2D(uTex,vUv)*0.227027;',
    '  s+=(texture2D(uTex,vUv+uDir*1.0)+texture2D(uTex,vUv-uDir*1.0))*0.1945946;',
    '  s+=(texture2D(uTex,vUv+uDir*2.0)+texture2D(uTex,vUv-uDir*2.0))*0.1216216;',
    '  s+=(texture2D(uTex,vUv+uDir*3.0)+texture2D(uTex,vUv-uDir*3.0))*0.054054;',
    '  s+=(texture2D(uTex,vUv+uDir*4.0)+texture2D(uTex,vUv-uDir*4.0))*0.016216;',
    '  gl_FragColor=s;',
    '}',
  ].join('\n');


  var COMPOSITE = [
    'precision mediump float;',
    'uniform sampler2D uBase;uniform sampler2D uB1;uniform sampler2D uB2;uniform sampler2D uB3;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec4 base=texture2D(uBase,vUv);',
    '  vec4 b=(texture2D(uB1,vUv)*0.30+texture2D(uB2,vUv)*0.45+texture2D(uB3,vUv)*0.45)*0.664;',
    '  b=clamp(b,0.0,1.0);',
    '  vec3 rgb=1.0-(1.0-base.rgb)*(1.0-b.rgb);',
    '  float ba=max(b.a,max(b.r,max(b.g,b.b)));',
    '  float a=1.0-(1.0-base.a)*(1.0-ba);',
    '  gl_FragColor=vec4(min(rgb,vec3(a)),clamp(a,0.0,1.0));',
    '}',
  ].join('\n');

  // ------------------------------------------------------------------ setup --

  var progScene, progChroma, progPre, progBlur, progComp, buf;
  var targets = {};
  var W = 0, H = 0, BW = 0, BH = 0, BW2 = 0, BH2 = 0, BW3 = 0, BH3 = 0, dpr = 1;

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  function program(frag) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {};
    var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) {
      var name = gl.getActiveUniform(p, i).name;
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p: p, u: u };
  }

  function target(w, h) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex: tex, fb: fb, w: w, h: h };
  }

  function freeTargets() {
    for (var k in targets) {
      gl.deleteTexture(targets[k].tex);
      gl.deleteFramebuffer(targets[k].fb);
    }
    targets = {};
  }

  function init() {
    progScene = program(SCENE);
    progChroma = program(CHROMA);
    progPre = program(PREFILTER);
    progBlur = program(BLUR);
    progComp = program(COMPOSITE);
    buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    W = 0;
    resize();
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 4096);
    var w = Math.max(1, Math.min(maxTex, Math.round(canvas.clientWidth * dpr)));
    var h = Math.max(1, Math.min(maxTex, Math.round(canvas.clientHeight * dpr)));
    if (w === W && h === H) return false;
    W = canvas.width = w;
    H = canvas.height = h;
    BW = Math.max(1, Math.ceil(W / 4));
    BH = Math.max(1, Math.ceil(H / 4));
    BW2 = Math.max(1, Math.ceil(W / 8));
    BH2 = Math.max(1, Math.ceil(H / 8));
    BW3 = Math.max(1, Math.ceil(W / 16));
    BH3 = Math.max(1, Math.ceil(H / 16));
    freeTargets();
    targets.scene = target(W, H);
    targets.ca = target(W, H);
    targets.a = target(BW, BH);
    targets.b = target(BW, BH);
    targets.c = target(BW2, BH2);
    targets.d = target(BW2, BH2);
    targets.e = target(BW3, BH3);
    targets.f = target(BW3, BH3);
    return true;
  }

  function pass(prog, tgt, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.fb : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.p);
  }

  function bindTex(unit, tex, loc) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  // Smooth pointer-hover tilt
  var hoverX = 0, hoverY = 0, targetX = 0, targetY = 0;

  function draw(time) {
    hoverX += (targetX - hoverX) * 0.08;
    hoverY += (targetY - hoverY) * 0.08;

    // 1. scene
    pass(progScene, targets.scene, W, H);
    gl.uniform2f(progScene.u.uRes, W, H);
    gl.uniform1f(progScene.u.uTime, time);
    gl.uniform2f(progScene.u.uHover, hoverX, hoverY);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Chromatic Aberration 
    var aspect = W / H;
    var ca = 0.002;
    pass(progChroma, targets.ca, W, H);
    bindTex(0, targets.scene.tex, progChroma.u.uScene);
    gl.uniform2f(progChroma.u.uOff, ca, ca * aspect);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. Multi-scale wide Bloom 
    pass(progPre, targets.a, BW, BH);
    bindTex(0, targets.ca.tex, progPre.u.uTex);
    gl.uniform2f(progPre.u.uTexel, 1 / W, 1 / H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pass(progBlur, targets.b, BW, BH);
    bindTex(0, targets.a.tex, progBlur.u.uTex);
    gl.uniform2f(progBlur.u.uDir, 1.4 / BW, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pass(progBlur, targets.a, BW, BH);
    bindTex(0, targets.b.tex, progBlur.u.uTex);
    gl.uniform2f(progBlur.u.uDir, 0, 1.4 / BH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pass(progBlur, targets.c, BW2, BH2);
    bindTex(0, targets.a.tex, progBlur.u.uTex);
    gl.uniform2f(progBlur.u.uDir, 1.8 / BW2, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pass(progBlur, targets.d, BW2, BH2);
    bindTex(0, targets.c.tex, progBlur.u.uTex);
    gl.uniform2f(progBlur.u.uDir, 0, 1.8 / BH2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pass(progBlur, targets.e, BW3, BH3);
    bindTex(0, targets.d.tex, progBlur.u.uTex);
    gl.uniform2f(progBlur.u.uDir, 2.0 / BW3, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    pass(progBlur, targets.f, BW3, BH3);
    bindTex(0, targets.e.tex, progBlur.u.uTex);
    gl.uniform2f(progBlur.u.uDir, 0, 2.0 / BH3);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 4. Composite 
    pass(progComp, null, W, H);
    bindTex(0, targets.ca.tex, progComp.u.uBase);
    bindTex(1, targets.a.tex, progComp.u.uB1);
    bindTex(2, targets.d.tex, progComp.u.uB2);
    bindTex(3, targets.f.tex, progComp.u.uB3);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ------------------------------------------------------------------- loop --

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var raf = 0, start = performance.now(), lost = false;

  function frame(now) {
    raf = 0;
    if (lost) return;
    resize();
    draw((now - start) / 1000);
    if (!document.hidden && !(reduceMotion && reduceMotion.matches)) raf = requestAnimationFrame(frame);
  }

  function kick() {
    if (!raf && !lost) raf = requestAnimationFrame(frame);
  }

  window.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse') return;
    targetX = (e.clientX / window.innerWidth) * 2 - 1;
    targetY = 1 - (e.clientY / window.innerHeight) * 2;
  }, { passive: true });
  document.addEventListener('pointerleave', function () {
    targetX = 0;
    targetY = 0;
  });

  document.addEventListener('visibilitychange', kick);
  if (reduceMotion && reduceMotion.addEventListener) reduceMotion.addEventListener('change', kick);
  if (window.ResizeObserver) new ResizeObserver(kick).observe(canvas);
  else window.addEventListener('resize', kick);

  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    lost = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  });
  canvas.addEventListener('webglcontextrestored', function () {
    lost = false;
    targets = {};
    init();
    kick();
  });

  try {
    init();
  } catch (err) {
    console.error('hero3d:', err);
    return;
  }
  kick();
})();

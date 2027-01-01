// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// Makes web/src/peak.js, the dots of the mountain on the login page:  JS=web/src/peak.js node tools/peak.mjs 4 /tmp/peak.png
// 4 picks the landscape. The png is only a preview. Docky itself never runs this.
import zlib from 'node:zlib'; import fs from 'node:fs';
const SEED=+(process.argv[2]??3), OUT=process.argv[3]??`d${SEED}.png`, N=+(process.argv[4]??3); // N: picture pixels per dot
const W=330,H=290,SS=2;
const P=new Uint32Array(65536);{let a=SEED*7919+1;for(let i=0;i<65536;i++){a=(a+0x6D2B79F5)|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;P[i]=(t^t>>>14)>>>0}}
const hash=(x,y)=>P[(x*197+y*7177+((x*y)&1023)*31)&65535]/4294967296;
const noise=(x,y)=>{const i=Math.floor(x),j=Math.floor(y),f=x-i,g=y-j,u=f*f*f*(f*(f*6-15)+10),v=g*g*g*(g*(g*6-15)+10);const a=hash(i,j),b=hash(i+1,j),c=hash(i,j+1),d=hash(i+1,j+1);return (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v};
const ridge=(x,y,o)=>{let a=.55,s=0,w=1;for(let k=0;k<o;k++){let n=1-Math.abs(noise(x,y)*2-1);n*=n;s+=n*a*w;w=Math.min(1,Math.max(0,n*1.7));a*=.5;const t=x*1.62-y*1.18;y=x*1.18+y*1.62;x=t+5.3}return s};
const fb=(x,y,o=4)=>{let a=.5,s=0;for(let k=0;k<o;k++){s+=a*noise(x,y);a*=.5;x=x*2.03+3.7;y=y*2.03+1.9}return s};
const sm=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)};
const R=k=>hash(k,77);
const peaks=[[.2,.6,4.6,1.18],[-2.3,1.5,3.0,1.0],[2.55,1.4,3.2,1.05],[-4.6,3.2,2.7,.85],[5.0,3.2,2.9,.85],[-.95,-1.0,1.75,.95],[1.45,-1.1,1.6,.9]];
const H0=(x,z)=>{const wx=x+.42*(fb(x*1.3+9,z*1.3)-.47),wz=z+.42*(fb(x*1.3,z*1.3+5)-.47);let hh=0;
 peaks.forEach(([px,pz,top,sl],k)=>{const dx=wx-px,dz=wz-pz,d=Math.hypot(dx,dz)+1e-6,c=dx/d,q=dz/d;
  const r=1-Math.abs(noise(c*1.7+k*7+SEED+20+d*.12,q*1.7+30)*2-1),r2=1-Math.abs(noise(c*4.2+k*5+50+d*.3,q*4.2+60)*2-1);
  const v=top-sl*d*(1.3-.5*r-.2*r2)+.075*d*d*Math.min(1,3/d);hh=Math.max(hh,v)});
 return hh+(.5*ridge(x*.9+2,z*.9+4,7)-.22)*Math.min(1,.2+hh*.3)};
const GX=2200,GZ=1500,X0=-8,X1=8,Z0=-4,Z1=6.9,G=new Float32Array(GX*GZ);for(let j=0;j<GZ;j++)for(let i=0;i<GX;i++)G[j*GX+i]=H0(X0+(X1-X0)*i/(GX-1),Z0+(Z1-Z0)*j/(GZ-1));
const h=(x,z)=>{const u=(x-X0)/(X1-X0)*(GX-1),v=(z-Z0)/(Z1-Z0)*(GZ-1);if(u<0||v<0||u>=GX-1||v>=GZ-1)return 0;const i=u|0,j=v|0,f=u-i,g=v-j,k=j*GX+i;return (G[k]*(1-f)+G[k+1]*f)*(1-g)+(G[k+GX]*(1-f)+G[k+GX+1]*f)*g};
const norm=v=>{const l=Math.hypot(...v);return v.map(a=>a/l)},sun=norm([-.8,.6,-.62]),cam=[.1,1.7,-10.5];
const cast=(o,d,tmax,near)=>{let t=near,p=t;while(t<tmax){const e=o[1]+d[1]*t-h(o[0]+d[0]*t,o[2]+d[2]*t);if(e<0){let a=p,b=t;for(let k=0;k<8;k++){const m=(a+b)/2;o[1]+d[1]*m-h(o[0]+d[0]*m,o[2]+d[2]*m)<0?b=m:a=m}return b}p=t;t+=Math.max(.008,e*.38);if(d[1]>0&&o[1]+d[1]*t>5)return -1}return -1};
const img=new Float32Array(W*H);
for(let j=0;j<H;j++)for(let i=0;i<W;i++){let sum=0;for(let s=0;s<SS*SS;s++){const fx=(i+(s%SS+.5)/SS)/W*2-1,fy=1-(j+((s/SS|0)+.5)/SS)/H*2;
 const d=norm([fx*.335*W/H,fy*.335+.035,1]),t=cast(cam,d,17,4);let l=0;
 if(t>0){const x=cam[0]+d[0]*t,y=cam[1]+d[1]*t,z=cam[2]+d[2]*t,e=.009,n=norm([h(x-e,z)-h(x+e,z),2*e,h(x,z-e)-h(x,z+e)]);
  const df=Math.max(0,n[0]*sun[0]+n[1]*sun[1]+n[2]*sun[2]),lit=df>0&&cast([x,y+.012,z],sun,5,.02)<0?df:0;
  const snow=sm(.75,1.45,y+.7*(fb(x*2.4,z*2.4)-.47))*sm(.24,.4,n[1]+.2*(fb(x*8,z*8)-.47));
  l=snow*(.09+.1*n[1]+1.12*Math.pow(lit,1.25))+(1-snow)*(.02+.22*lit);
  const haze=1-Math.exp(-Math.max(0,t-9)*.075);l=l*(1-haze)+.12*haze;
  const mist=1-sm(.0,1.1,y+.6*(fb(x*.7+4,y*2.2)-.47));l=l*(1-mist)+.36*mist}
 sum+=l}
 img[j*W+i]=sum/SS/SS}
// pines in front of the mist, dark with a little snow on the sunny side
const trees=[];for(let k=0;k<30;k++){const a=(k+.5)/30,m=Math.pow(Math.abs(a-.5)*2,1.6);trees.push([a*W+(hash(k,3)-.5)*14,H*(1.0-.05*hash(k,8)),H*(.1+.2*m+.11*hash(k,5)*(.5+m)),k])}trees.sort((a,b)=>a[1]-b[1]);
for(const [cx,by,th,k] of trees)for(let j=Math.floor(by-th);j<H;j++)for(let i=Math.floor(cx-th*.4);i<cx+th*.4;i++){if(i<0||i>=W||j<0)continue;const v=(j+.5-(by-th))/th;if(v>1)continue;const q=Math.pow(v,.85)*Math.max(6,th/7.5),ti=q-Math.floor(q),u=i+.5-cx,sd=u<0?1:2,w=v*th*.23*(.5+.6*ti)*(.75+.5*hash(Math.floor(q)+k*9,sd))+.6;if(Math.abs(u)<w){const a=Math.abs(u)/w;img[j*W+i]=u<0&&a>.25&&ti>.35+.35*a&&ti<.62+.35*a&&hash(i+k,j+500)>.35?.55:0}}
// stars, then melt into the page at the edges
for(let k=0;k<70;k++){const x=hash(k,41)*W|0,y=hash(k,43)*H*.6|0;let free=true;for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){if(img[Math.min(H-1,Math.max(0,y+a))*W+Math.min(W-1,Math.max(0,x+b))]>0)free=false}if(free)img[y*W+x]=2+hash(k,9)}
for(let j=0;j<H;j++)for(let i=0;i<W;i++){const v=img[j*W+i];if(v>=2)continue;const e=sm(0,.2,i/W)*sm(0,.12,1-i/W)*sm(0,.1,1-j/H);img[j*W+i]=Math.min(1,v)*e}
// error diffusion, back and forth
const on=new Uint8Array(W*H),buf=Float32Array.from(img);
for(let j=0;j<H;j++){const r=j%2;for(let c=0;c<W;c++){const i=r?W-1-c:c,k=j*W+i;if(img[k]>=2){on[k]=1;continue}const v=buf[k],o=v>.5+.16*(hash(i+700,j+90)-.5)?1:0;on[k]=o;const e=v-o,s=r?-1:1,put=(a,b,f)=>{const X=i+a*s,Y=j+b;if(X>=0&&X<W&&Y<H&&img[Y*W+X]<2)buf[Y*W+X]+=e*f};if(img[k]<.004)continue;put(1,0,7/16);put(-1,1,3/16);put(0,1,5/16);put(1,1,1/16)}}
if(process.env.JS){const B=Buffer.alloc(Math.ceil(W*H/8));on.forEach((v,k)=>{if(v)B[k>>3]|=128>>(k&7)});fs.writeFileSync(process.env.JS,`// The snowy mountain beside the login: one bit for every dot, worked out beforehand. Loaded only on that page, on wide screens.
export const W = ${W}, H = ${H};
const BITS = '${B.toString('base64')}';
// Drawn once, with \`n\` screen pixels for a dot and the gap after it. Nothing runs after that.
export function draw(canvas, n) {
  const bits = atob(BITS), size = n - Math.max(1, Math.round(n / 3)), g = canvas.getContext('2d');
  canvas.width = W * n; canvas.height = H * n;
  const img = g.createImageData(W * n, H * n), px = new Uint32Array(img.data.buffer);
  for (let k = 0; k < W * H; k++) {
    if (!(bits.charCodeAt(k >> 3) & 128 >> (k & 7))) continue;
    const at = Math.floor(k / W) * n * W * n + (k % W) * n;
    for (let a = 0; a < size; a++) px.fill(0xffe6dad6, at + a * W * n, at + a * W * n + size);
  }
  g.putImageData(img, 0, 0);
}
`)}
// 1 bit PNG: clear or dot
const w=W*N,hh=H*N,row=Math.ceil(w/8),raw=Buffer.alloc((row+1)*hh),D=N-Math.max(1,Math.round(N/3));
for(let j=0;j<H;j++)for(let i=0;i<W;i++)if(on[j*W+i])for(let a=0;a<D;a++)for(let b=0;b<D;b++){const x=i*N+b,y=j*N+a;raw[y*(row+1)+1+(x>>3)]|=128>>(x&7)}
const crcT=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^n>>>1:n>>>1;return n>>>0}),crc=b=>{let c=~0;for(const x of b)c=crcT[(c^x)&255]^c>>>8;return ~c>>>0};
const ch=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]),o=Buffer.alloc(8+b.length);o.writeUInt32BE(d.length,0);b.copy(o,4);o.writeUInt32BE(crc(b),4+b.length);return o};
const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(hh,4);ih[8]=1;ih[9]=3;
fs.writeFileSync(OUT,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),ch('IHDR',ih),ch('PLTE',Buffer.from([0x24,0x24,0x24,0xd6,0xda,0xe6])),...(process.env.BG?[]:[ch('tRNS',Buffer.from([0,255]))]),ch('IDAT',zlib.deflateSync(raw,{level:9})),ch('IEND',Buffer.alloc(0))]));
console.log(OUT,w,hh,fs.statSync(OUT).size);

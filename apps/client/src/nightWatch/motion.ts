// Time is measured in seconds from lock. Peg centres lie between adjacent sectors.
export const pathFor = (from: number, target: number) => (from - target + 25) % 25;
export const spins=Array.from({length:25},(_,d)=>{
 const step=360/25, count=125+d, travel=step*count;
 const drive=.48, cruise=.06, start=drive+cruise, coast=6-start, power=2.08;
 const peak=travel/(drive*.5+cruise+coast/power);
 function angle(t: number){
   if(t<=0)return 0;
   if(t>=6)return travel;
   if(t<drive){
     const x=t/drive;
     return peak*drive*x*x*x*(1-.5*x)
   }
   if(t<start)return peak*(drive*.5+t-drive);
   return travel-peak*coast/power*((6-t)/coast)**power
 }
 // Release at the right shoulder of a passing brass pin. The spring is
 // compressed by contact with the next pin if its return is incomplete.
 const release=1.1, runup=2.42;
 const hits=Array.from({length:count},(_,i)=>{
   const target=(i+.5)*step+release;
   let a=0,b=6;
   for(let j=0;j<28;j++){const h=(a+b)*.5;if(angle(h)<target)a=h;else b=h}
   return (a+b)*.5
 });
 function state(t: number){
   const x=angle(t);
   if(t<=0||t>=6)return [x,0,0,0];
   const i=Math.max(0,Math.floor((x-release)/step+.5));
   const phase=x-(i+.5)*step;
   const contact=Math.max(0,Math.min(1,(phase+runup)/(release+runup)));
   const age=i?t-hits[i-1]:1;
   const recoil=age<.23?Math.exp(-age*26)*(Math.cos(76*age)+.34*Math.sin(76*age)):0;
   const load=contact>0?Math.max(contact,recoil):recoil;
   const speed=(angle(t+.0001)-angle(t-.0001))*5000;
   return [x,load*29,speed,Math.max(0,1-age/.075)**2]
 }
 const events=hits.map((t,i)=>{
   const spacing=Math.min(t-(hits[i-1]??0),(hits[i+1]??6)-t);
   const accent=Math.min(1,spacing/.135);
   return {t,rate:1.04+.045*Math.sin(i*17)-.12*accent,gain:(.19+.57*accent)*(1+.065*Math.cos(23*i))}
 });
 return {state,events,hits,travel}
});

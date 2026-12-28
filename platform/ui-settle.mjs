// Assertions on a rendered page: same comparison as node:assert, read again until the
// interface reaches the expected state, within a bounded delay. The last failure is thrown.
// An absence is only meaningful after a positive event showing that the action was handled.
import assert from 'node:assert/strict';
const limit=10_000,pause=50;
async function settle(check){
 const end=Date.now()+limit;
 for(;;){
  try{return await check();}catch(error){if(!(error instanceof assert.AssertionError)||Date.now()>=end)throw error;}
  await new Promise(resolve=>setTimeout(resolve,pause));
 }
}
// ui.equal(()=>locator.count(),2) and the like; ui.until takes a whole block of reads and assertions.
export const ui=Object.fromEntries(['equal','notEqual','deepEqual','notDeepEqual','match','doesNotMatch'].map(name=>[name,(read,expected,message)=>settle(async()=>assert[name](await read(),expected,message))]));
ui.ok=(read,message)=>settle(async()=>assert.ok(await read(),message));
ui.until=settle;
// Opens a <details> through its summary and waits until its content is displayed: before the first
// rendered frame a field inside silently refuses the focus. An open one is left alone.
ui.open=async details=>{
 if(!await details.evaluate(el=>el.open))await details.locator(':scope>summary').click();
 await ui.equal(()=>details.evaluate(el=>el.open),true,'section opened');
 await ui.ok(()=>details.evaluate(el=>[...el.children].some(child=>child.tagName!=='SUMMARY'&&child.checkVisibility())),'section displayed');
 await ui.painted(details.page());
};
// Two rendered frames: what the page had already received is now displayed.
ui.painted=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
// Waits until an element keeps the same box for ten rendered frames: its opening or closing is over.
ui.still=locator=>ui.ok(()=>locator.evaluate(async el=>{
 const box=()=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height].join();},first=box();
 for(let i=0;i<10;i++){await new Promise(requestAnimationFrame);if(box()!==first)return false;}
 return true;
}),'element at rest');
// To be called before the action: resolves once the matching request is answered or cancelled, and displayed.
ui.ended=(page,matches)=>new Promise((resolve,reject)=>{
 const stop=()=>{clearTimeout(timer);page.off('requestfinished',done);page.off('requestfailed',done);};
 const done=request=>{if(matches(new URL(request.url()))){stop();resolve(ui.painted(page));}};
 const timer=setTimeout(()=>{stop();reject(new assert.AssertionError({message:'the awaited request never ended'}));},limit*2);
 page.on('requestfinished',done);page.on('requestfailed',done);
});

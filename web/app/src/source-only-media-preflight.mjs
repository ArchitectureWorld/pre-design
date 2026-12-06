import {renderSourceChronologyAsTable} from './source-only-chronology.mjs';

// Pure archive-candidate planning; the persistence path must still validate the full normalized draft.
export function planSourceOnlyMediaCheck({draft, originForBlock, photoIds, validatePage, convertChronology=false}) {
  if (!Array.isArray(draft?.blocks) || !(photoIds instanceof Set) || typeof validatePage!=='function' ||
      typeof originForBlock!=='function') throw new TypeError('Unverified candidate or media validator');
  const findings=[], conversions=[], seen=new Set();
  const blocks=draft.blocks.map(block=>{
    if (typeof block?.id!=='string' || !block.id || seen.has(block.id) || !Array.isArray(block.items))
      throw new TypeError('Unverified block or pages');
    seen.add(block.id);
    const items=block.items.map((item,i)=>{
      const next=convertChronology ? renderSourceChronologyAsTable(item) : item;
      try { validatePage([{item:next}], photoIds); }
      catch (err) {
        if(err?.code!=='SOURCE_ONLY_MEDIA') throw err;
        findings.push({blockId:block.id, pagePosition:i+1, origin:originForBlock(block.id), code:err.code});
        return item;
      }
      if(next!==item) conversions.push({blockId:block.id,pagePosition:i+1,origin:originForBlock(block.id)});
      return next;
    });
    return items.every((item,i)=>item===block.items[i]) ? block : {...block,items};
  });
  return {draft:conversions.length?{...draft,blocks}:draft,findings,conversions};
}

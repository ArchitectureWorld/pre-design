import {isDeepStrictEqual} from 'node:util'
import {decodeLayoutResponse} from './layout-library/response.mjs'

// Some providers deliver the very same finished research card twice. Prose can
// separate the two display blocks; it cannot authorize choosing between competing cards.
export function decodeSectionResearchResponse(raw){
 try{return decodeLayoutResponse(raw)}catch(error){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>240000)throw error
  const fences=raw.match(/\x60{3}/gu)?.length??0
  if(fences!==2&&fences!==4)throw error
  const blocks=[...raw.matchAll(/\x60{3}json[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}/giu)]
  // One explicitly fenced card can be explained in prose that mentions the
  // empty-array notation. Never discard a second standalone JSON value.
  if(fences===2&&blocks.length===1){
   const [block]=blocks,prefix=raw.slice(0,block.index),tail=raw.slice(block.index+block[0].length)
   const prose=part=>part.split(/\r?\n/u).every(line=>
    !/^[ \t]*\[/u.test(line)&&!/[{}\[\]]/u.test(line.replace(/\b(?:conclusions?|evidenceIndexes|evidence|gaps|assumptions)\[\d+\]|\[\]/gu,'')))
   if(!/(?:^|[\r\n])[ \t]*$/u.test(prefix)||!/^\s*$/u.test(tail.split(/\r?\n/u)[0])||!prose(prefix)||!prose(tail))throw error
   const value=JSON.parse(block[1])
   if(!value?.finding||Array.isArray(value))throw error
   return value
  }
  if(blocks.length!==2)throw error
  let offset=0
  for(const block of blocks){
   const prefix=raw.slice(offset,block.index)
   if(!/(?:^|[\r\n]|<\/think>)[ \t]*$/u.test(prefix)||/[{}]/u.test(prefix)||/^[ \t]*\[/mu.test(prefix))throw error
   offset=block.index+block[0].length
  }
  if(raw.slice(offset).trim())throw error
  const first=JSON.parse(blocks[0][1]),second=JSON.parse(blocks[1][1])
  if(!first?.finding||Array.isArray(first)||!isDeepStrictEqual(first,second))throw error
  return first
 }
}


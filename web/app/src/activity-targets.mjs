import {nativeFigures} from './layout-library/composition-render.mjs'

export function pageActivityTarget(page,version){
 return {kind:'page',id:page.id,pageId:page.id,version,title:page.item.title}
}

export function imageActivityTarget(page,version,key){
 const figures=nativeFigures(page.item)
 const index=figures.findIndex(f=>f.generatedKey===key)
 const mediaId=index>=0?'figure-'+index:['diagram','timeline'].includes(key)?key:null
 if(!mediaId)return pageActivityTarget(page,version)
 return {kind:'image',id:page.id+'#media-'+mediaId,pageId:page.id,mediaId,version,
  title:figures[index]?.caption||page.item[key]?.title||page.item.title}
}

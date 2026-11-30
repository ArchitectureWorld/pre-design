export function figureAssetKey(figure) {
 return figure.source==='web'?JSON.stringify(['web',figure.publicationUrl,figure.evidenceExcerpt,...(figure.imageUrl?[figure.imageUrl]:[])]):figure.materialId
}

export function acceptEmbeddedFigure(asset) {
 const url=asset?.dataUrl??''
 return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)
  ||(asset?.format==='svg'&&/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(url))
}

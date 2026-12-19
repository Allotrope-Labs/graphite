// Include the legacy driver, swapped defaults and layout-independent letters.
const pairs = [['F9','F8'],['F13','F14'],['Space','F8'],['F8','F9'],['KeyA','KeyB']];
function* bindings() {
  for (const profile of ['dual','huion','wacom','surface','single'])
    for (const huionFix of [false,true])
      for (const [lower,upper] of pairs) yield {profile,huionFix,lower,upper};
}
module.exports = {pairs,bindings};

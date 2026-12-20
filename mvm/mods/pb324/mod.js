// pb324: the head accessories of V3.24's characters. Its equip/index.json adds the V3.24 layout to the Cross one:
//   charas[id].fit = "team:body" (Equipment.pef Common._Transform per body), entries[key].fits[fit] = { file, at: [x, y, z, scale] }
//   on the attach bone; charas[id].helmet / mask = its own default items, helmet null = none; family null = no Cross item fits it.
// A V3.24 part-built model has the index's attach bone (Bone_HeadGearAttach); a model the export took from Cross has only HelmetPointDummy.
export default ({ headgear }) => {
  headgear((chara, ix) => {
    const ch = ix.charas[chara];
    if (!ch?.fit) return undefined; // not a V3.24 character: the Cross rule
    return {
      attach: [ix.attach, "HelmetPointDummy"],
      // its own body's fit, else its family's Cross GLB
      piece: (key) => {
        const e = ix.entries[key], file = ch.family ? e?.files[ch.family] : undefined;
        return e?.fits?.[ch.fit] ?? (file ? { file } : null);
      },
      helmet: ch.helmet === null ? null : ch.helmet ?? "helmet_default",
      mask: ch.mask ?? null,
    };
  });
};

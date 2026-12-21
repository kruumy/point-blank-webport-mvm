// pb324: the head accessories of V3.24's characters. Its equip/index.json adds the V3.24 layout to the Cross one:
//   charas[id].fit = "team:body" (Equipment.pef Common._Transform per body), entries[key].fits[fit] = { file, at: [x, y, z, scale] }
//   on the attach bone; charas[id].helmet / mask = its own default items, helmet null = none; family null = no Cross item fits it.
//   entries[key].headType[team] = the head cut worn under the item: 0 full hair, 1 trimmed, 2 cropped, 3 none (the item is the head);
//   coversFace = the item hides the face; heads[charas[id].face][cut] = that head's GLB; charas[id].cut = the one in its model, absent = a whole-body model (full hair).
// A V3.24 part-built model has the index's attach bone (Bone_HeadGearAttach); a model the export took from Cross has only HelmetPointDummy.
const CUT = ["X", "Y", "Z", null];
/** a head's materials: V3.24's faces (f_m_hide_ori_diff) and hats built into a model (a_h_af_fbi_diff), and the face, head and hair of a whole-body model
 *  (the Tarantula soccer model's face and ViperRed's sunglasses have names of their own) */
const HEAD = /^[fms]_m_|^[ao]_h_|[_)](head|face|hair)([-_]|$)|\(tarantula_soccer\)|^sunglasses_/i;
const hides = (material) => HEAD.test(material);
/** the families whose whole-body model wears a balaclava: it stays, and fits, under a hat that leaves the face in view */
const MASKED = new Set(["SWAT_Male", "SWAT_Female"]);
/** whole-body models with a hat built in: bare or under a full-hair item, they take the full-hair head */
const HATTED = new Set(["chou_fbi"]);

export default ({ headgear }) => {
  headgear((chara, ix) => {
    const ch = ix.charas[chara];
    if (!ch?.fit) return undefined; // not a V3.24 character: the Cross rule
    const team = ch.fit.split(":")[0];
    return {
      attach: [ix.attach, "HelmetPointDummy"],
      // its own body's fit, else its family's Cross GLB
      piece: (key) => {
        const e = ix.entries[key], file = ch.family ? e?.files[ch.family] : undefined;
        return e?.fits?.[ch.fit] ?? (file ? { file } : null);
      },
      helmet: ch.helmet === null ? null : ch.helmet ?? "helmet_default",
      mask: ch.mask ?? null,
      hidesMask: (key) => !!ix.entries[key]?.coversFace,
      under: (key) => {
        const e = key ? ix.entries[key] : null;
        if (e && !e.fits?.[ch.fit]) return undefined; // a Cross GLB, made for the model's own head
        const cut = CUT[e?.headType?.[team] ?? 0], whole = ch.cut === undefined;
        if (cut === (whole ? "X" : ch.cut) && !HATTED.has(chara)) return undefined;
        const bone = whole ? "Head" : undefined; // its head mesh goes on into the neck and chest
        if (!cut) return { hides, file: null, bone };
        if (whole && e && !e.coversFace && MASKED.has(ch.family)) return undefined;
        const file = ix.heads?.[ch.face]?.[cut];
        return file ? { hides, file, bone } : undefined;
      },
    };
  });
};

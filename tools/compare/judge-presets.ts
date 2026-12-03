// The five answers production gives an Overland upload (overlandRouter.ts: `{"result":"ok"}`, or with `set` one
// of the four presets), by the SHA-256 of their text: the only answers a preset case may explain (section 4).
// The test recomputes them from production's own preset code.
export const okAnswer = "1aad36b0fb02621b951649811957ba7ad67d4838c2932d02088f7d6e8db74313";
export const presetAnswers = [
  "8e71980ee273bcdab6b44a15274596e54103fbc1a732bcc1c8e214fe8eef2898",
  "8c8f5cd04e7fc6deb1e2fb632ccebab15af36d36fee57a250f9d4ec5e3942687",
  "043508422b235cc17a25578789f69770faf7b6eae0315955cdfdf19be6d908b9",
  "b273c79079da945427f5c2666696e9aac4acea12f0ae9341e60ff00a745d43a0",
];
const known = [okAnswer, ...presetAnswers];

/** Whether both digests are among the five and differ. */
export const isPresetDifference = (production: string | null, peer: string | null): boolean =>
  production !== null &&
  peer !== null &&
  production !== peer &&
  known.includes(production) &&
  known.includes(peer);

// The available caption styles. Each style = a way of showing the text; the colors come from the theme and the font from the fonts folder.
export const STYLES = {
  sentence: {
    id: "sentence",
    wordLevel: false,
    maxLines: 2,
    name: { ar: "جملة كاملة تتبدّل", en: "Full sentence" },
    desc: {
      ar: "تظهر الجملة كاملة ثم تتغيّر فجأة إلى الجملة التالية",
      en: "The whole phrase appears, then switches at once to the next one",
    },
  },
  highlight: {
    id: "highlight",
    wordLevel: true,
    maxLines: 1,
    activeColor: true,
    name: { ar: "تمييز بلون الثيم", en: "Color highlight" },
    desc: {
      ar: "تظهر الكلمات معاً وتتلوّن الكلمة المنطوقة (ذهبي في الثيم الافتراضي)",
      en: "Words show together; the spoken word takes the accent color",
    },
  },
  pop: {
    id: "pop",
    wordLevel: true,
    maxLines: 1,
    activeColor: true,
    scale: 1.18,
    layoutScale: 1.18, // Batch 3: = scale, so that the enlarged word does not exceed the limit of the safe area
    animate: true,
    name: { ar: "تمييز مع تكبير (Pop)", en: "Pop highlight" },
    desc: {
      ar: "الكلمة المنطوقة تتلوّن وتكبر بحركة قصيرة",
      en: "The spoken word changes color and pops larger",
    },
  },
  circle: {
    id: "circle",
    wordLevel: true,
    maxLines: 1,
    marker: true,
    name: { ar: "دائرة فوق الكلمة", en: "Dot above word" },
    desc: {
      ar: "دائرة ملوّنة تنتقل فوق الكلمة التي يتم نطقها الآن",
      en: "A colored dot moves above the word being spoken",
    },
  },
  pill: {
    id: "pill",
    wordLevel: true,
    maxLines: 1,
    pill: true,
    name: { ar: "كبسولة خلف الكلمة", en: "Pill behind word" },
    desc: {
      ar: "كبسولة ملوّنة خلف الكلمة المنطوقة",
      en: "A colored capsule sits behind the spoken word",
    },
  },
};

export const STYLE_IDS = Object.keys(STYLES);
export const SIZE_FACTOR = { S: 0.046, M: 0.058, L: 0.072 };
export const POSITIONS = ["bottom", "center", "top"];

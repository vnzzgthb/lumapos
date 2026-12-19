export const SILKY_EASE = [0.22, 1, 0.36, 1] as const;

export const MOTION_SPRINGS = {
  navPill: { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.8 },
  cartItem: { type: "spring" as const, stiffness: 460, damping: 36 },
  tactileTap: { type: "spring" as const, stiffness: 550, damping: 32 },
  toast: { type: "spring" as const, stiffness: 380, damping: 30 },
};

export const bentoContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.04, delayChildren: 0.02 },
  },
};

export const bentoCardVariants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.34, ease: SILKY_EASE },
  },
};

export const modalVariants = {
  hidden: { opacity: 0, scale: 0.96, y: 8 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.22, ease: SILKY_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    y: 6,
    transition: { duration: 0.16, ease: "easeIn" as const },
  },
};

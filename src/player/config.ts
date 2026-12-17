// A person of average build, in metres and seconds.
export const BODY_RADIUS = 0.24;
export const BODY_HEIGHT = 1.76;
/** The base of the neck, which the head turns about. */
export const NECK_HEIGHT = 1.5;
/** From the neck to the eyes, with the head level: up and forward. */
export const EYE_UP = 0.13;
export const EYE_FORWARD = 0.09;

export const WALK_SPEED = 1.24;
export const SPRINT_SPEED = 2.35;
/** How fast the body takes up a new speed and sheds an old one, per second. */
export const ACCELERATION = 7;
export const DECELERATION = 9;

/** Radians turned per pixel the mouse moves. */
export const LOOK_SENSITIVITY = 0.0021;
export const MAX_PITCH = (84 * Math.PI) / 180;

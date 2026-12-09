import * as Schema from "effect/Schema";

const Size = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

export const AnnotationBounds = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Size,
  height: Size,
});

export const AnnotationViewport = Schema.Struct({
  width: Size,
  height: Size,
  scrollX: Schema.Finite,
  scrollY: Schema.Finite,
});
export type AnnotationViewport = typeof AnnotationViewport.Type;

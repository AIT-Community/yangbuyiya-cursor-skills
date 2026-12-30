import Konva from 'konva/lib/Core'
import { Rect } from 'konva/lib/shapes/Rect'
import { Circle } from 'konva/lib/shapes/Circle'
import { Line } from 'konva/lib/shapes/Line'
import { Text } from 'konva/lib/shapes/Text'
import type { Box, Visual } from './model'
import { cornerPoint, corners } from './elementEditing'
import type { Handle, Point } from './pathEditing'

type Overlay = {
  preview?: Box
  selected?: Visual
  hover?: Visual
  resize?: boolean
  paths?: Point[][]
  original?: Point[]
  route?: Point[]
  points?: Handle[]
  highlight?: Point[]
  ink?: Point[]
  readOnly?: boolean
}

export function drawOverlay(layer: Konva.Layer, state: Overlay) {
  const px = 1 / layer.scaleX()
  layer.destroyChildren()
  function line(points: Point[] | undefined, stroke: string, width: number, dash?: number[]) {
    if (!points?.length) return
    layer.add(
      new Line({
        points: points.flatMap((p) => [p.x, p.y]),
        stroke,
        strokeWidth: px * width,
        lineCap: 'round',
        lineJoin: 'round',
        dash: dash?.map((d) => d * px),
      }),
    )
  }
  function box(b?: Box, soft = false) {
    if (!b) return
    layer.add(
      new Rect({
        x: b.x,
        y: b.y,
        width: b.w,
        height: b.h,
        stroke: soft ? '#fa773e' : '#ff6026',
        strokeWidth: px * (soft ? 1 : 2),
        fill: state.readOnly ? 'transparent' : soft ? '#f9713311' : '#ff682711',
      }),
    )
  }
  box(state.hover, true)
  box(state.selected)
  box(state.preview)
  if (state.resize && state.selected) {
    for (const c of corners) {
      const { x, y } = cornerPoint(state.selected, c)
      layer.add(
        new Rect({
          x: x - 4 * px,
          y: y - 4 * px,
          width: 8 * px,
          height: 8 * px,
          cornerRadius: px * 1.5,
          fill: '#fff',
          stroke: '#f85a1b',
          strokeWidth: px * 1.5,
        }),
      )
    }
  }
  for (const points of state.paths ?? []) line(points, '#537eb395', 1.5, [4, 4])
  line(state.original, '#757585', 2.5, [5, 4])
  line(state.route, '#ffffffaa', 4.5)
  line(state.route, '#2174e8', 2.2)
  line(state.highlight, '#ff6622', 4)
  if (state.route?.length) {
    const a = state.route[0],
      b = state.route[state.route.length - 1]
    for (const h of state.points ?? []) {
      if (h.key === 'arc') line([a, h, b], '#d68843', 1, [3, 3])
      if (h.key === 'pin' || h.key === 'span') line([a, h], '#9666c4', 1, [3, 3])
      const fill =
        h.key === 'via'
          ? '#008276'
          : h.key === 'arc'
            ? '#d5671d'
            : h.key === 'pin' || h.key === 'span'
              ? '#7b4aa8'
              : '#155ab5'
      const r = (h.label.length > 1 ? 11 : 9) * px
      layer.add(new Circle({ x: h.x, y: h.y, radius: r, fill, stroke: '#fff', strokeWidth: px * 1.5 }))
      layer.add(
        new Text({
          x: h.x - r,
          y: h.y - r,
          width: 2 * r,
          height: 2 * r,
          align: 'center',
          verticalAlign: 'middle',
          text: h.label,
          fontSize: px * 10,
          fontStyle: 'bold',
          fill: '#fff',
        }),
      )
    }
  }
  line(state.ink, '#00a88d', 3)
  layer.batchDraw()
}

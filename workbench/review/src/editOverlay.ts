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
  safeArea?: Box
  members?: Box[]
  placement?: { from: Point; to: Point; ghost: Box }
  guide?: Point[]
  gripOrigin?: Box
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
  function outline(b: Box, color: string, dash: number[], width = 1) {
    layer.add(
      new Rect({
        x: b.x,
        y: b.y,
        width: b.w,
        height: b.h,
        stroke: color,
        strokeWidth: px * width,
        dash: dash.map((n) => px * n),
      }),
    )
  }
  if (state.safeArea) {
    const frame = state.safeArea
    for (const k of [0.05, 0.1]) {
      const inset = { x: k * frame.w, y: k * frame.h, w: frame.w * (1 - 2 * k), h: frame.h * (1 - 2 * k) }
      outline(inset, '#0d162c99', [5, 5], 2)
      outline(inset, '#f6fcffe0', [5, 5])
    }
  }
  if (state.guide?.length) {
    line(state.guide, '#fff9', 4)
    line(state.guide, '#7349d7', 2)
    for (const p of [state.guide[0], state.guide.at(-1)!])
      layer.add(
        new Circle({ x: p.x, y: p.y, radius: 4 * px, stroke: '#7349d7', strokeWidth: px * 2, fill: '#fff' }),
      )
  }
  for (const b of state.members ?? []) outline(b, '#008475', [3, 3], 1.2)
  if (state.gripOrigin) outline(state.gripOrigin, '#008475b5', [4, 4], 1.3)
  if (state.placement) {
    const { from, to, ghost } = state.placement
    outline(ghost, '#078c80', [5, 4], 2)
    line([from, to], '#ffffffc9', 3.5)
    line([from, to], '#088379', 2, [5, 4])
    for (const p of [from, to]) {
      layer.add(
        new Circle({ x: p.x, y: p.y, radius: 8 * px, stroke: '#0c7467', strokeWidth: px * 2, fill: '#fff' }),
      )
      layer.add(new Circle({ x: p.x, y: p.y, radius: (p === to ? 5 : 3) * px, fill: '#0c7467' }))
    }
  }
  function box(b?: Box, soft = false) {
    if (!b) return
    layer.add(
      new Rect({
        x: b.x,
        y: b.y,
        width: b.w,
        height: b.h,
        stroke: b === state.preview ? '#f06847' : soft ? '#31d6b0' : '#0bb093',
        strokeWidth: px * (soft ? 1 : 2),
        fill: state.readOnly
          ? 'transparent'
          : b === state.preview
            ? '#ff682711'
            : soft
              ? '#63e2c114'
              : '#1cad9c0e',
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
          stroke: '#069681',
          strokeWidth: px * 1.5,
        }),
      )
    }
  }
  for (const points of state.paths ?? []) line(points, '#537eb395', 1.5, [4, 4])
  line(state.original, '#757585', 2.5, [5, 4])
  line(state.route, '#ffffffaa', 4.5)
  line(state.route, '#744ce0', 2.2)
  line(state.highlight, '#ff6622', 4)
  if (state.route?.length) {
    const a = state.route[0],
      b = state.route[state.route.length - 1]
    for (const h of state.points ?? []) {
      if (h.key === 'arc' || h.guides) {
        const [from, to] = h.guides ?? [a, b]
        line([from, h, to], '#9968ea', 1.3, [4, 3])
        layer.add(
          new Rect({
            x: h.x - 5 * px,
            y: h.y - 5 * px,
            width: px * 10,
            height: px * 10,
            cornerRadius: px * 1.5,
            fill: '#d7c7ff',
            stroke: '#6033bf',
            strokeWidth: px * 1.6,
          }),
        )
        continue
      }
      if (h.key === 'pin' || h.key === 'span') line([a, h], '#9666c4', 1, [3, 3])
      const fill =
        h.key === 'via'
          ? '#008276'
          : h.key === 'grip'
            ? '#076b65'
            : h.key === 'pin' || h.key === 'span'
              ? '#7b4aa8'
              : '#6033bf'
      const r = (h.label.length > 1 ? 11 : 8) * px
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

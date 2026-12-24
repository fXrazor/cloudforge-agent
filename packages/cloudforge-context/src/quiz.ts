export * as Quiz from "./quiz.js"

import { mkdirSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

/**
 * A quiz an agent writes about the open architecture. CloudForge Studio shows it as clickable questions in AI Studio,
 * keeps the score itself and removes the file once it has read it. The agent never marks the answers.
 */
export interface Question {
  readonly question: string
  readonly options: readonly string[]
  readonly answer: number
  readonly why: string
  readonly topic?: string
}

export const limits = { questions: 15, options: 5, text: 600, question: 1_500 } as const

/** `x.comments.json` or `x.json` next to the comments, so every harness that can comment can also set a quiz. */
export const fileFor = (commentsFile: string) =>
  path.join(path.dirname(commentsFile), `${path.basename(commentsFile, ".json")}.quiz.json`)

const text = (value: unknown, limit: number = limits.text) =>
  typeof value === "string" && value.trim() !== "" && value.length <= limit ? value.trim() : undefined

/** The questions, or what is wrong with them in words the agent can act on. */
export function check(value: unknown): { questions: Question[] } | { error: string } {
  if (!Array.isArray(value) || value.length === 0 || value.length > limits.questions)
    return { error: `Give 1 to ${limits.questions} questions.` }
  const questions: Question[] = []
  for (const [index, item] of value.entries()) {
    const raw = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>
    const at = `Question ${index + 1}`
    const question = text(raw.question, limits.question)
    const why = text(raw.why, limits.question)
    const options = Array.isArray(raw.options) ? raw.options.map((option) => text(option)) : []
    if (!question || !why) return { error: `${at} needs question and why, each under ${limits.question} characters.` }
    if (options.length < 2 || options.length > limits.options || options.some((option) => !option))
      return { error: `${at} needs 2 to ${limits.options} options, each a short text.` }
    if (new Set(options.map((option) => option!.toLowerCase())).size !== options.length)
      return { error: `${at} has the same option twice.` }
    if (!Number.isInteger(raw.answer) || Number(raw.answer) < 0 || Number(raw.answer) >= options.length)
      return { error: `${at}: answer is the position of the right option, counted from 0.` }
    questions.push({ question, options: options as string[], answer: Number(raw.answer), why, topic: text(raw.topic) })
  }
  return { questions }
}

/** Writes through a temporary file and a rename, so Studio never reads half a quiz. */
export function write(file: string, quiz: { title: string; author: string; questions: readonly Question[] }) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: 1, ...quiz })}\n`)
  renameSync(temp, file)
}

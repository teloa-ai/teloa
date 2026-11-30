import { z } from 'zod'
import { projectDefinition, type ProjectDetail, type ProjectFields } from '@teloa/protocol'

// The user may close the form halfway through a sentence or with a required field empty.
const enteredFields = z.strictObject({
  ...projectDefinition.shape,
  title: z.string().max(160),
  goal: z.string().max(8000),
  scope: z.string().max(4000),
  outOfScope: z.string().max(4000).default(''),
  acceptance: z.string().max(4000),
})
export const projectEditorDraft = z.strictObject({
  base: z
    .strictObject({ id: z.uuid(), revision: z.int().nonnegative(), fields: enteredFields })
    .nullable(),
  fields: enteredFields,
  titleEdited: z.boolean(),
})
export type ProjectEditorDraft = z.infer<typeof projectEditorDraft>
export function projectFields(
  project: ProjectDetail | null,
): ProjectFields & { outOfScope: string } {
  return {
    title: project?.title ?? '',
    goal: project?.goal ?? '',
    scope: project?.scope ?? '',
    outOfScope: project?.outOfScope ?? '',
    acceptance: project?.acceptance ?? '',
    dueDate: project?.dueDate ?? null,
    employeeIds: project?.members.map((m) => m.id).sort() ?? [],
    leaderId: project?.leaderId ?? null,
  }
}
export function openProjectDraft(project: ProjectDetail | null): ProjectEditorDraft {
  const fields = projectFields(project)
  return {
    base: project ? { id: project.id, revision: project.revision, fields } : null,
    fields,
    titleEdited: !!project?.title,
  }
}

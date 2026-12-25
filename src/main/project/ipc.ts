import { readFile, writeFile } from 'node:fs/promises'
import { createProject } from '@shared/engine'
import { Project } from '@shared/schema'
import { handle } from '../ipc'

/** Projects are plain JSON files (*.cutroom.json). TODO(shell): recent-projects list in userData. */
export function registerProjectIpc(): void {
  handle('project', {
    create: async (opts) => createProject(opts),
    open: async (path) => ({ project: Project.parse(JSON.parse(await readFile(path, 'utf8'))), path }),
    save: async (project, path) => {
      if (!path) throw new Error('save needs a path (use app.saveFile first)')
      await writeFile(path, JSON.stringify(Project.parse(project), null, 2))
      return { path }
    },
    recent: async () => [],
  })
}

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { repository } from './native-installation.mjs'

/** All teams of an installation use the locally verified image selected for that release. */
export function nativeTeamImage(state, project, tag, inspect) {
  const db = new DatabaseSync(join(state, 'team-image.sqlite'))
  try {
    db.exec(
      'PRAGMA busy_timeout=1200000; BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS installed (tag TEXT PRIMARY KEY, image_id TEXT NOT NULL)',
    )
    const selected = db.prepare('SELECT image_id FROM installed WHERE tag=?').get(tag)
    if (selected) {
      if (inspect('image', selected.image_id)?.Id !== selected.image_id)
        throw new Error(
          'Restore the enrolled Node image ' + selected.image_id + ' before preparing this team',
        )
      return selected.image_id
    }
    let image = inspect('image', tag)
    if (!image) {
      if (tag !== project + '-node:community')
        throw new Error('Install the configured Node image first')
      const build = spawnSync(
        'docker',
        [
          'build',
          '-f',
          join(repository, 'deploy/community/Node.Dockerfile'),
          '-t',
          tag,
          repository,
        ],
        {
          env: { ...process.env, DOCKER_BUILDKIT: '1' },
          stdio: ['ignore', 2, 2],
          timeout: 1200000,
        },
      )
      if (build.error || build.status !== 0)
        throw new Error(
          'Could not build the pinned team Node image. Check the Docker build output above and verify the BuildKit plugin with docker buildx version.',
        )
      image = inspect('image', tag)
    }
    if (!/^sha256:[0-9a-f]{64}$/.test(image?.Id ?? ''))
      throw new Error('Could not identify the installed Node image')
    db.prepare('INSERT INTO installed (tag,image_id) VALUES (?,?)').run(tag, image.Id)
    db.exec('COMMIT')
    return image.Id
  } finally {
    db.close()
  }
}

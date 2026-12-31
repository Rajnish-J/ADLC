import { describe, expect, it } from 'vitest'
import { parseGitHubRepoUrl } from './url.js'

describe('parseGitHubRepoUrl', () => {
  it.each([
    'https://github.com/octocat/hello-world',
    'https://github.com/octocat/hello-world/',
    'https://github.com/octocat/hello-world.git',
    '  https://github.com/octocat/hello-world  ',
  ])('reads %s', (url) => {
    expect(parseGitHubRepoUrl(url)).toEqual({ owner: 'octocat', name: 'hello-world' })
  })

  it('keeps dots in a name', () => {
    expect(parseGitHubRepoUrl('https://github.com/octocat/octocat.github.io')).toEqual({
      owner: 'octocat',
      name: 'octocat.github.io',
    })
  })

  it.each([
    'https://gitlab.com/octocat/hello',
    'https://dev.azure.com/org/project/_git/repo',
    'https://github.com.evil.test/octocat/hello',
    'https://token@github.com/octocat/hello',
    'http://github.com/octocat/hello',
    'git@github.com:octocat/hello.git',
    'https://github.com/octocat',
    'https://github.com/octocat/hello/tree/main',
    'https://github.com/octocat/..',
    'file:///tmp/repo',
  ])('refuses %s', (url) => {
    expect(() => parseGitHubRepoUrl(url)).toThrow(expect.objectContaining({ statusCode: 400 }))
  })
})

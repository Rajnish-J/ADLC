// What the selection is measured with: the tools of two MCP servers as they describe them, and messages with the tool
// that each one needs. Left out of the build.
import type { Choice } from './words.js'

const GITHUB = `add_issue_comment: Add a comment to a specific issue in a GitHub repository.
create_branch: Create a new branch in a GitHub repository
create_issue: Create a new issue in a GitHub repository.
create_or_update_file: Create or update a single file in a GitHub repository.
create_pull_request: Create a new pull request in a GitHub repository.
create_repository: Create a new GitHub repository in your account or specified organization
delete_file: Delete a file from a GitHub repository
fork_repository: Fork a GitHub repository to your account or specified organization
get_commit: Get details for a commit from a GitHub repository
get_file_contents: Get the contents of a file or directory from a GitHub repository
get_latest_release: Get the latest release in a GitHub repository
get_me: Get details of the authenticated GitHub user.
get_release_by_tag: Get a specific release by its tag name in a GitHub repository
get_tag: Get details about a specific git tag in a GitHub repository
get_team_members: Get member usernames of a specific team in an organization.
get_teams: Get details of the teams the user is a member of.
issue_read: Get information about a specific issue in a GitHub repository.
list_branches: List branches in a GitHub repository
list_commits: Get list of commits of a branch in a GitHub repository.
list_issues: List issues in a GitHub repository.
list_pull_requests: List pull requests in a GitHub repository.
list_releases: List releases in a GitHub repository
list_tags: List git tags in a GitHub repository
merge_pull_request: Merge a pull request in a GitHub repository.
pull_request_read: Get information on a specific pull request in GitHub repository.
pull_request_review_write: Create and/or submit, delete review of a pull request.
push_files: Push multiple files to a GitHub repository in a single commit
request_copilot_review: Request a GitHub Copilot code review for a pull request.
search_code: Fast and precise code search across ALL GitHub repositories using GitHub's native search engine.
search_issues: Search for issues in GitHub repositories using issues search syntax
search_pull_requests: Search for pull requests in GitHub repositories using issues search syntax
search_repositories: Find GitHub repositories by name, description, readme, topics, or other metadata.
search_users: Find GitHub users by username, real name, or other profile information.
update_issue: Update an existing issue in a GitHub repository.
update_pull_request: Update an existing pull request in a GitHub repository.
update_pull_request_branch: Update the branch of a pull request with the latest changes from the base branch.`

const CALENDAR = `create_event: Creates an event in the calendar, with guests and a place.
delete_event: Deletes an event from the calendar.
find_free_time: Finds times when all of the given people are free.
list_events: Lists the events of a calendar between two dates.
update_event: Changes the time, place or guests of an event.`

const toolsOf = (id: string, serverName: string, text: string): Choice[] =>
  text.split('\n').map((line) => {
    const [tool, description] = line.split(/: (.*)/s) as [string, string]
    const server = { id, name: serverName, tool }
    return { name: `mcp__${serverName.toLowerCase()}__${tool}`, label: `${tool} (${serverName})`, description, server }
  })

export const EXAMPLE_TOOLS = [...toolsOf('1', 'GitHub', GITHUB), ...toolsOf('2', 'Calendar', CALENDAR)]

/** A message, and the tools of which one has to be picked. Without any, the message needs none. */
export const EXAMPLES: [message: string, ...needs: string[]][] = [
  ['What GitHub repos do I have?', 'search_repositories'],
  ['List the open issues in octo/shop', 'list_issues', 'search_issues'],
  ['Show me the open pull requests', 'list_pull_requests', 'search_pull_requests'],
  ['Merge PR 42', 'merge_pull_request'],
  ['Create an issue about the broken login page', 'create_issue'],
  ['Add a comment to issue 17 that I am working on it', 'add_issue_comment'],
  ['Which branches are there?', 'list_branches'],
  ['Make a new branch called fix-login', 'create_branch'],
  ['What changed in the last commits on main?', 'list_commits', 'get_commit'],
  ['Show me commit a1b2c3', 'get_commit'],
  ['What does the file README.md say?', 'get_file_contents'],
  ['Delete the file old.txt', 'delete_file'],
  ['What is the latest release?', 'get_latest_release', 'list_releases'],
  ['Open a pull request from fix-login to main', 'create_pull_request'],
  ['Ask Copilot to review my pull request', 'request_copilot_review'],
  ['Search the code for parseDate', 'search_code'],
  ['Where is the function parseDate used?', 'search_code'],
  ['Who am I on GitHub?', 'get_me'],
  ['Which teams am I in?', 'get_teams'],
  ['Who is in the platform team?', 'get_team_members'],
  ['Fork the repository octo/shop', 'fork_repository'],
  ['Close issue 12', 'update_issue'],
  ['Is there already a ticket about slow search?', 'search_issues', 'list_issues'],
  ['Approve pull request 8', 'pull_request_review_write'],
  ['What is pull request 8 about?', 'pull_request_read'],
  ['Bring my PR branch up to date', 'update_pull_request_branch'],
  ['Find the user octocat', 'search_users'],
  ['List the tags', 'list_tags'],
  ['When are Kim and Lee both free next week?', 'find_free_time'],
  ['What events are in my calendar tomorrow?', 'list_events'],
  ['What is on tomorrow?', 'list_events'],
  ['Move the planning event to Friday', 'update_event'],
  ['Create an event for the demo on Monday', 'create_event'],
  ['Cancel the planning event', 'delete_event'],
  ['Why does the build fail since yesterday?', 'list_commits', 'get_commit', 'search_issues', 'list_issues'],
  ['Thanks, that was very good!'],
  ['Hello'],
  ['Good morning, how are you?'],
]

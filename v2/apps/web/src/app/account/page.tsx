// Who is signed in. A plain page until #33 designs the app shell.
import { getMe } from '../../server/auth/getMe.ts'

export default async function AccountPage() {
  const { user, organization } = await getMe('/account')
  return (
    <main>
      <h1>{user.displayName}</h1>
      <p>{user.email}</p>
      <p>{organization.name}</p>
      <p>
        <a href="/settings/tokens">Personal access tokens</a>
      </p>
      <a href="/login">Sign out</a>
    </main>
  )
}

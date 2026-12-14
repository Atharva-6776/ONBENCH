import { signout } from '../app/actions';

export default function SignOutButton() {
  return (
    <form action={signout}>
      <button type="submit">Sign out</button>
    </form>
  );
}

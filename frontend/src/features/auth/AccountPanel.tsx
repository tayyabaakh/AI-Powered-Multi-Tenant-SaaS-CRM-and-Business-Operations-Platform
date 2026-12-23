import { useAuth, useSignedInUser } from './auth-context';

/** Who is signed in, on a colored surface. */
export function AccountPanel({ className = '' }: { className?: string }) {
  const user = useSignedInUser();
  const { signOut } = useAuth();
  return (
    <div className={className}>
      <div className="px-3">
        <p className="truncate font-semibold">{user.name}</p>
        <p className="truncate text-sm text-white/85" title={user.email}>
          {user.email}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void signOut()}
        className="mt-2 flex min-h-11 w-full items-center rounded-md px-3 font-semibold hover:bg-black/15"
      >
        Sign out
      </button>
    </div>
  );
}

import { Link } from 'react-router';
import { buttonClass } from '../../components/ui/button-class';
import { StateMessage } from '../../components/ui/StateMessage';

export function NoAccess({ status }: { status?: 'suspended' | 'archived' }) {
  return (
    <StateMessage
      title={status ? `This organization is ${status}` : 'You cannot open this organization'}
      action={
        <Link to="/organizations" className={buttonClass('primary')}>
          Choose another organization
        </Link>
      }
    >
      {status
        ? 'Nobody can work in it until its owner makes it active again.'
        : 'It may not exist, or you may not be a member of it. Ask an owner or admin of the organization to add you.'}
    </StateMessage>
  );
}

import {Icon} from './icon';
import {expenseStatus} from './finance-domain';

/** Keep the stored workflow values; presentation is shared by both expense views. */
export function ExpenseStatus({status,iconOnly=false}:{status?:string;iconOnly?:boolean}) {
  const label=expenseStatus(status);
  const state=label==='Payée'?'paid':label==='Envoyé'?'sent':'draft';
  return <span className={'expense-status is-'+state+(iconOnly?' expense-status-icon':'')} aria-hidden={iconOnly||undefined}>
    <Icon name={state==='paid'?'cash':state==='sent'?'mail':'edit'}/>
    {!iconOnly&&label}
  </span>;
}

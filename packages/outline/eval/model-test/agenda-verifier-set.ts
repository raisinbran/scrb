/**
 * Invented, hand-written labelled sentences for the verifier pilot. Written by the same author as the
 * rules finder, so a small regression-style set, not an independent evaluation. `truth` is whether the
 * sentence really states what its label says. Nothing here comes from a real meeting.
 */
export interface LabelledSentence {
  label: 'decision' | 'action';
  /** The sentence the rules finder would have labelled. */
  text: string;
  /** One or two preceding lines of context. */
  before: string[];
  truth: boolean;
}

const L = (
  label: LabelledSentence['label'],
  truth: boolean,
  text: string,
  ...before: string[]
): LabelledSentence => ({ label, truth, text, before });

export const LABELLED: LabelledSentence[] = [
  // Real decisions
  L('decision', true, 'We decided to move the launch to April.', 'The date keeps slipping.'),
  L('decision', true, 'Everyone agreed on the smaller venue.', 'We compared three options.'),
  L(
    'decision',
    true,
    "Let's go with the second supplier.",
    'Their price is lower and they deliver sooner.',
  ),
  L(
    'decision',
    true,
    'The team approved the revised plan.',
    'Legal sent their notes this morning.',
  ),
  L('decision', true, 'We decided not to renew the contract.', 'Costs are up again this year.'),
  L('decision', true, "We've agreed to freeze hiring until June.", 'Budget is tight.'),
  L('decision', true, 'We selected Northwind as the hosting provider.', 'Three vendors bid.'),
  L(
    'decision',
    true,
    'We agreed that training moves to Fridays.',
    'Mondays clash with the sprint review.',
  ),
  L('decision', true, 'We settled on a flat fee of $4,000.', 'They came down from six.'),
  L('decision', true, 'It was decided to pause the migration.', 'The audit is not finished.'),
  // Rules would label these decisions; they are not
  L('decision', false, "I'm not convinced we agreed.", 'Did we settle the budget last week?'),
  L('decision', false, "If everyone agrees, we'll go with B.", 'Waiting on legal.'),
  L('decision', false, "Honestly I would say let's go with B.", 'Just my opinion.'),
  L('decision', false, 'Tentatively we agreed on Friday.', 'Pending the client reply.'),
  L('decision', false, "We decided, although I'm unsure.", 'It might get reversed.'),
  L('decision', false, 'We agreed that it is too early to say.', 'The numbers are not in yet.'),
  L('decision', false, 'We decided to go ahead only if legal approves.', 'Legal has not replied.'),
  L('decision', false, 'We agreed to talk about it again next month.', 'Nothing is settled.'),
  L(
    'decision',
    false,
    'We decided to ask the vendor for another quote.',
    'No choice has been made.',
  ),
  L(
    'decision',
    false,
    'They approved the draft, but we still have no go-ahead.',
    'Waiting on sign-off.',
  ),
  // Real actions
  L('action', true, 'Priya will send the draft to legal by Friday.', 'The draft is ready.'),
  L('action', true, "I'll circulate the notes after the call.", 'Good, thanks.'),
  L('action', true, 'Ben will book the room for the offsite.', 'We need a larger space.'),
  L('action', true, 'Dee will confirm the licence status on Monday.', 'The key has not arrived.'),
  L('action', true, 'Sam will update the budget sheet tonight.', 'Numbers changed after the call.'),
  // Rules would label these actions; they are not
  L('action', false, 'Priya will send the notes if she remembers.', 'She often forgets.'),
  L(
    'action',
    false,
    'Sam will check the logs, unless the outage is over.',
    'It may resolve itself.',
  ),
  L('action', false, 'We will review the plan once legal has replied.', 'Nothing is scheduled.'),
  L('action', false, 'Ben will probably email them.', 'Not certain.'),
  L('action', false, 'I will finish the report, said no one ever.', 'Joking about the backlog.'),
];

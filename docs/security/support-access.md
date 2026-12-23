# Support access

In the reference an administrator chooses an end date, and one person of the vendor's support team can then open the organization without a visible user, with nearly all rights, until that day or until it is taken back.

## Decision: the page exists, the switch does not

Settings > Security Control > Support Access shows the state "off", the disabled field and the reason. Nothing is stored and no code lets anybody in.

- **There is no vendor.** Whoever runs this CRM runs it for themselves. A switch without somebody behind it would be untrue; an account or key kept ready for "support" would be a back door that waits for its first thief.
- **A hidden user would be new power.** Everywhere else a person with access is a member that administrators can see. Support access is built on the opposite.
- **A time-limited invitation was considered and not built.** It needs memberships that end by themselves, checked in every place that reads a member, and jobs, schedules and shared records of a person who silently stops existing. An ordinary invitation gives the same help with parts that exist and are tested: a profile with only the needed rights, sign-ins in the login history, changes in the audit log under the person's own name, and access that ends when the person is removed. The page describes this way. What it lacks is the end by itself, and the page says that too.

Security policies fit helpers well: a policy for the one user can ask for two-step sign-in, allow only their address and end their sessions after a day.

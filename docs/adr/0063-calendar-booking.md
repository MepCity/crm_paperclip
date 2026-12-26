# ADR 0063 — Calendar booking

Public booking uses an opaque form key, scoped render tokens and hashed management
tokens. Management links carry the secret in a URL fragment. The embedded page
submits on its own origin. Visits update daily totals without retaining addresses.
Public responses expose host display names and available start times.

A reservation and its activity are committed together through the record store.
Availability and limits use the current record revision. A competing record write
forces a fresh calculation. Calendar changes and booking commits share an
organization lock. Booking activities use the form creator's automation context and
the selected host's ownership. Booked activities carry a calendar booking history
source. Erasure removes the visitor's booking rows, tokens and linked activities,
while retaining aggregate counts.

A slot holds one booking by default. An explicit capacity allows identical starts
on the same meeting or call form. Appointment services retain their one-appointment
rule and apply explicit slot capacity across the form. Daily and weekly limits apply to each host on the form in the organization
zone. The booking horizon includes the stated date. Existing appointments retain
their duration. Rescheduling retains the host. Cancellation removes a meeting
from the calendar and uses the existing cancelled state for calls and appointments.
An unmatched appointment can create a contact. An unmatched call remains unlinked.

Configuration copies start inactive. They require a new activation to publish
in the receiving organization. A sandbox can edit its copy with public access
disabled. Reservations, personal links and analytics stay with their organization.
An installation backup includes the tables through its ordinary catalog snapshot.

After success, visitors can keep their management link before continuing to the
configured destination. Unrecoverable submission failures can redirect. Slot
conflicts and correctable field errors keep the visitor on the form.

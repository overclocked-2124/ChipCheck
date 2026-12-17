# Research objective

Given a finite budget of calls to a binary embedded-test oracle, how often can a planner find one failing vector? Once it finds a vector, how many extra calls recover the region, and which assumptions make that recovery meaningful?

The unit of analysis is a campaign. The primary discoverability outcome is a first failure in at most sixty proposals. The localization outcome requires agreement at every inclusive integer endpoint. Search time is censored at the budget. Boundary cost is conditional on discovery. The practical motivation is that a reported success rate hides boundary calls that consume real bench time.

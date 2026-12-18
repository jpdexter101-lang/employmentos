# EmploymentOS

## Product Requirements & Technical Design Document

**Document type:** Product requirements and implementation handoff\
**Audience:** Lead engineer, product/design, implementation agents\
**Status:** Initial product definition\
**Working name:** EmploymentOS\
**Purpose:** Define an AI-powered platform that helps people manage the
complete job-search lifecycle, from career profile creation through job
discovery, applications, employer communications, interviews, and
offers.

------------------------------------------------------------------------

## 1. Product vision

EmploymentOS is an AI employment agent that helps a person find suitable
work and manage the administrative burden of pursuing it.

The product is not merely a resume generator or job board. It connects
the entire workflow:

1.  Build and maintain an accurate career profile.
2.  Generate truthful, job-specific application materials.
3.  Discover and evaluate relevant job opportunities.
4.  Prepare and, where permitted, complete job applications.
5.  Track every application and related document.
6.  Monitor connected email accounts for employer communications.
7.  Identify what each message means and associate it with the correct
    application.
8.  Notify and brief the user when action is needed.
9.  Prepare appropriate responses and follow-ups.
10. Help the user prepare for interviews and evaluate offers.

**Core promise:** The user should not have to manually organize,
remember, and administer every part of their job search. EmploymentOS
handles the repetitive work while keeping the user informed and in
control of consequential decisions.

### 1.1 Product principles

-   **Truth over optimization:** Never invent employment history,
    skills, credentials, dates, accomplishments, or metrics to improve
    an application.
-   **User agency:** The user controls their profile, job preferences,
    connected accounts, and automation permissions.
-   **Explainability:** Show why a job was recommended, why a match
    score was assigned, and what information was used in an application.
-   **Reliable execution:** Track what was prepared, attempted,
    submitted, confirmed, or left incomplete. Never report a submission
    as successful without evidence.
-   **One source of truth:** Maintain one canonical career profile and
    application history. Tailored resumes and answers are generated from
    that profile.
-   **Lifecycle management:** An application remains active in the
    system after submission. Email, interviews, follow-ups, and offers
    are part of the same record.
-   **Privacy by design:** Mailbox access and personal employment data
    are sensitive. Collect the minimum necessary data and provide clear
    controls.
-   **Accessible and practical UX:** Support mobile use, interruptions,
    low technical confidence, and users who may be unfamiliar with
    hiring terminology.

------------------------------------------------------------------------

## 2. Target users and use cases

### 2.1 Primary audience

People actively seeking employment who want to reduce the time and
effort required to find and pursue opportunities.

The product should be useful to: - People entering the workforce or
changing careers. - People without traditional degrees or conventional
career histories. - People with employment gaps. - People whose
experience is practical, self-taught, project-based, or difficult to
communicate on a resume. - People managing many applications at once. -
People who need assistance organizing employer communications and
interview preparation.

The product must not assume that a user has a degree, uninterrupted
employment history, or a conventional professional background.

### 2.2 Core user stories

-   As a job seeker, I want to enter my experience once and reuse it
    across applications.
-   As a job seeker, I want my resume tailored to a job posting without
    false or exaggerated claims.
-   As a job seeker, I want to find jobs based on location, salary,
    schedule, work arrangement, and other requirements.
-   As a job seeker, I want to understand why a job matches me and what
    qualifications I may be missing.
-   As a job seeker, I want help completing applications without
    repeatedly entering the same information.
-   As a job seeker, I want to know whether an application was actually
    submitted.
-   As a job seeker, I want employer emails automatically connected to
    the correct application.
-   As a job seeker, I want to be reminded what a job was and what I
    submitted when an employer contacts me weeks later.
-   As a job seeker, I want interview preparation based on the actual
    job description, my submitted resume, and the employer's
    correspondence.
-   As a job seeker, I want follow-up messages drafted at appropriate
    times.
-   As a job seeker, I want to decide which actions the agent may
    perform automatically.

------------------------------------------------------------------------

## 3. Product scope and modules

The platform consists of the following major modules:

1.  Career Profile
2.  Resume and Application Material Intelligence
3.  Job Discovery
4.  Job Fit and Opportunity Intelligence
5.  Application Workspace and Automation
6.  Employer Communications Engine
7.  Interview Preparation
8.  Follow-up and Task Management
9.  Career Pipeline Dashboard
10. User Preferences, Permissions, and Security

These modules should share a common data model rather than operate as
disconnected tools.

------------------------------------------------------------------------

## 4. Career Profile

The Career Profile is the canonical source of truth for all
user-provided career information.

### 4.1 Profile information

Support structured records for:

**Personal and contact information** - Legal name and preferred name. -
Email addresses and phone numbers. - City, state, postal code, and
preferred job-search location. - Portfolio, personal website, and
professional profiles.

**Employment history** - Employer. - Job title. - Employment type. -
Location or remote status. - Start and end dates. - Responsibilities. -
Accomplishments. - Tools and technologies used. - Reason for leaving,
optional and private unless needed for an application.

**Education** - Institution. - Credential or degree. - Field of study. -
Completion date. - Relevant coursework, optional.

**Skills** - Skill name. - Category. - User-assessed proficiency. - Last
used. - Supporting evidence or related project. - Whether the skill is
professional, academic, personal-project, or self-taught experience.

**Projects and portfolio** - Project name. - Description. - User's
role. - Technologies. - Dates. - Outcomes and measurable results. -
Repository, website, demo, or documentation links.

**Certifications and licenses** - Name. - Issuer. - Issue and expiration
dates. - Credential identifier or verification URL, if applicable.

**Work preferences** - Desired job titles and role categories. -
Preferred industries. - Minimum and target compensation. - Full-time,
part-time, contract, temporary, or internship preferences. - Remote,
hybrid, or onsite preference. - Location and commute radius. - Work
schedule and availability. - Travel and relocation preferences. -
Employer exclusions and other constraints.

### 4.2 Evidence-backed claims

Every generated resume claim should be traceable to profile information.

For example, a statement such as "managed 40 Docker services" should
reference the user's corresponding experience record or project
evidence.

The system should distinguish: - User-confirmed facts. - AI-generated
wording based on confirmed facts. - AI suggestions awaiting user
confirmation. - Unsupported claims that must not be used.

The AI may improve wording, clarity, relevance, and emphasis. It must
not fabricate metrics or convert exposure into professional experience.

### 4.3 Profile completeness

Show missing or incomplete information and explain why it matters. Do
not block profile creation because optional information is missing.

------------------------------------------------------------------------

## 5. Resume and Application Material Intelligence

### 5.1 Master resume

The user maintains one master career profile. The system generates
application-specific documents from it.

Supported outputs: - ATS-oriented DOCX. - ATS-oriented PDF. - Designed
PDF for direct human sharing. - Cover letters. - Short professional
summaries. - Application-question responses. - Recruiter and employer
messages.

### 5.2 Job-specific tailoring workflow

For a selected job:

1.  Parse the job description.
2.  Extract responsibilities, required qualifications, preferred
    qualifications, skills, tools, experience, location, schedule, and
    compensation when available.
3.  Compare requirements against the Career Profile.
4.  Identify supported matches.
5.  Identify partial matches and gaps.
6.  Select the most relevant confirmed experience.
7.  Generate a tailored resume and optional cover letter.
8.  Show a before-and-after comparison or change summary.
9.  Allow the user to edit and approve the documents.
10. Save the exact versions used for the application.

### 5.3 Resume integrity rules

-   Never invent credentials, employers, job titles, dates, or
    responsibilities.
-   Never invent numbers, metrics, or business outcomes.
-   Do not describe a personal project as paid professional employment.
-   Do not imply enterprise experience when the evidence is personal or
    small-business experience.
-   Do not claim a skill solely because it appears in a job description.
-   Preserve accurate distinctions between professional, volunteer,
    academic, and personal-project experience.
-   If the system cannot verify a claim against the profile, ask the
    user or omit it.

### 5.4 ATS compatibility

Provide an ATS-friendly document format with: - Standard section
headings. - Logical reading order. - Conventional fonts and document
structure. - No reliance on icons, decorative graphics, or complex
columns to convey important information. - Text that remains selectable
and extractable. - Contact details and links represented as ordinary
text and hyperlinks.

The designed resume may use richer visual formatting, but it should be
intended for direct human review rather than assumed to parse reliably
in every ATS.

### 5.5 Document versioning

Store each generated document with: - Profile version. - Job posting
reference. - Generation timestamp. - User edits. - Approval status. -
Final submitted file. - Hash or other integrity identifier where
appropriate.

Never silently replace a document that was already submitted.

------------------------------------------------------------------------

## 6. Job Discovery Engine

### 6.1 Search criteria

Users should be able to define: - Job titles and role categories. -
Keywords and required skills. - Location, radius, and geographic
exclusions. - Remote, hybrid, and onsite preferences. - Minimum salary
and desired range. - Employment type. - Schedule and shift
preferences. - Experience level. - Education requirements. - Industry. -
Company preferences and exclusions. - Travel requirements. - Other
user-defined filters.

Support saved searches and recurring discovery.

### 6.2 Job sources

Use permitted and reliable sources, prioritizing: - Employer career
pages. - Authorized job-board APIs and feeds. - ATS job-posting
integrations. - Licensed job data providers. - Other sources whose terms
permit the intended use.

Do not assume every job board permits automated scraping, account
access, or application submission. Each source connector must document
its supported capabilities and restrictions.

### 6.3 Job normalization

Normalize listings into a common record: - Employer. - Job title. -
Location. - Work arrangement. - Employment type. - Compensation, if
provided. - Description. - Requirements. - Preferred qualifications. -
Posting date, if known. - Closing date, if known. - Original source. -
Original listing URL. - Employer application URL. - ATS/provider type,
if identifiable. - Listing status and last-verified timestamp.

Deduplicate listings using employer, title, location, source
identifiers, and URL.

### 6.4 Search freshness

Job listings can expire or be removed. Track when each listing was last
verified and avoid presenting stale opportunities as active without
qualification.

------------------------------------------------------------------------

## 7. Opportunity Intelligence and Match Scoring

The system should help users decide where to invest their time.

### 7.1 Match analysis

Compare the job posting with the Career Profile across: - Skills. -
Relevant experience. - Education and credentials. - Tools and
technologies. - Location and work arrangement. - Compensation. -
Schedule. - User-defined preferences.

### 7.2 Match explanation

Every match score must have an explanation.

Show: - Strong matches. - Partial matches. - Missing qualifications. -
Potential disqualifiers. - Unknown information. - Preference conflicts.

A score is an estimate of profile-to-posting alignment, not a prediction
of hiring probability.

Do not imply that a high match score means an employer will interview or
hire the user.

### 7.3 User controls

Allow users to adjust the importance of criteria. A user may prioritize
salary, location, remote work, schedule, or skill fit differently.

Do not automatically exclude a job merely because the user lacks a
preferred qualification unless the user has configured that
qualification as mandatory.

------------------------------------------------------------------------

## 8. Application Workspace and Automation

This module manages the application process from preparation through
confirmed submission.

### 8.1 Application preparation

For each selected job: 1. Retrieve the latest available job description.
2. Check whether the listing is still active. 3. Generate the
appropriate resume. 4. Generate a cover letter if requested or enabled.
5. Prepare answers to common application questions from confirmed
profile data. 6. Identify questions requiring user input. 7. Present an
application preview. 8. Record the documents and answers intended for
submission.

### 8.2 Application form completion

The application agent may: - Navigate supported application workflows. -
Enter contact information. - Populate employment and education
history. - Upload approved documents. - Answer questions using confirmed
profile information. - Save progress where the site supports it. -
Detect validation errors. - Identify unsupported or ambiguous
questions. - Report completion status.

### 8.3 Application question handling

Questions should be classified:

**Known factual questions** Examples: name, contact information,
employment dates, education. These may be filled from confirmed profile
data.

**Preference questions** Examples: desired salary, schedule, work
location. Use user-configured preferences.

**Narrative questions** Examples: "Why do you want to work here?"
Generate a draft grounded in the job and profile, then require review
unless the user has explicitly authorized that exact response category.

**Sensitive or consequential questions** Examples: legal declarations,
eligibility, background disclosures, sponsorship, disability or
demographic questions, and attestations. Never guess. Present the
question to the user and require an explicit answer. Do not infer
sensitive answers from other data.

**Unknown questions** Ask the user. Do not fabricate an answer to keep
an automation workflow moving.

### 8.4 Submission and authorization

The product must distinguish: - Draft prepared. - Ready for review. -
User approved. - Submission attempted. - Submission confirmed. -
Submission failed. - Submission status unknown.

Never label an application "submitted" merely because the agent clicked
a button or completed a form.

A submission confirmation page, confirmation identifier, or employer
confirmation email may provide evidence. Store the evidence and
confidence level.

### 8.5 Automation modes

Provide configurable autonomy levels:

**Assist** - AI prepares documents and answers. - User reviews and
submits. - Default for new users.

**Delegate** - User authorizes defined categories of applications and
actions. - Agent may complete and submit within those rules where the
integration and employer workflow permit it. - Unusual, ambiguous,
sensitive, or consequential questions are escalated.

**Autopilot** - Agent operates within explicit user-defined limits and
supported integrations. - User can set daily or weekly application
limits, role and salary constraints, excluded employers, and approval
requirements. - The agent must pause when it encounters an unsupported
workflow, uncertain answer, sensitive declaration, or other configured
escalation condition.

Automation must never bypass CAPTCHAs, evade access controls,
impersonate users beyond their authorization, or violate a site's terms
or technical restrictions. Where automated submission is not permitted
or supported, provide assisted completion and direct the user to finish
the process.

### 8.6 Duplicate prevention

Before applying: - Check for an existing application to the same
employer and role. - Detect likely duplicate listings. - Check prior
submission history. - Warn the user if a duplicate is suspected.

------------------------------------------------------------------------

## 9. Employer Communications Engine

This is a core differentiator. The application lifecycle continues after
submission.

### 9.1 Mailbox integration

Support authorized connections to: - Gmail / Google Workspace. -
Microsoft Outlook / Microsoft 365.

Use official OAuth-based authorization and provider-supported
notification or synchronization mechanisms.

Request the minimum permissions necessary. Prefer read-only access for
monitoring. Request send permissions only when the user enables sending
features.

The user must be able to disconnect a mailbox and revoke access.

### 9.2 Email monitoring

Monitor connected mailboxes for relevant employer communications.

Identify message types such as: - Application confirmation. - Recruiter
outreach. - Interview invitation. - Interview scheduling. - Request for
additional information. - Assessment or skills test. - Rejection. -
Offer. - Background-check or screening communication. - Onboarding
instructions. - Follow-up or status inquiry. - Unrecognized
employment-related correspondence.

### 9.3 Message-to-application matching

Associate messages with the correct application using available
evidence: - Sender address and domain. - Employer name. - Job title. -
Application identifiers. - Email thread and reply relationships. -
Dates. - Links and references in the message. - Existing application
history.

Store a confidence score and the evidence used.

If confidence is low or multiple applications could match, ask the user
to associate the message. Never silently attach an important message to
an unrelated application.

### 9.4 Email classification and extraction

For each relevant message, extract: - Employer and contact. - Related
job and application. - Message category. - Important dates and
deadlines. - Requested action. - Scheduling details. - Links and
attachments. - Response deadline, if stated. - Whether a reply is
expected.

Preserve the original message reference and allow the user to open the
original email.

### 9.5 Application status updates

Update the application timeline when evidence supports a state change.

Examples: - Confirmation email: application confirmed received. -
Interview invitation: interview requested. - Scheduling confirmation:
interview scheduled. - Rejection email: rejected. - Offer email: offer
received.

Do not infer rejection from silence or treat generic marketing messages
as application updates.

### 9.6 Notifications

Notify users about: - New employer responses. - Interview invitations. -
Requests for information. - Assessments. - Deadlines. - Offers. -
Messages requiring attention. - Unmatched or uncertain employer
communications.

Notification channels may include in-app notifications, email digests,
and push notifications where supported.

Allow users to configure quiet hours, notification categories, and
urgency.

------------------------------------------------------------------------

## 10. Application Memory and Briefings

A major product feature is helping users remember what they applied for
and prepare when an employer responds.

### 10.1 Application record

Each application should retain: - Original job posting and
description. - Employer and position. - Application date. - Compensation
and work conditions as advertised. - Resume and cover letter actually
submitted. - Answers submitted. - Submission confirmation. - Related
emails and conversations. - Recruiter and contact information. -
Application status. - Interview details. - Notes and follow-up history.

Preserve a snapshot of the job description because listings may change
or disappear.

### 10.2 Response briefing

When an employer contacts the user, generate a concise briefing
containing: - Employer and position. - Date of application. - Resume
version submitted. - Important qualifications emphasized. - Original job
responsibilities. - Salary and work arrangement, if known. - Previous
communications. - What the employer is asking for. - What the user needs
to do next.

Example:

**New interview invitation**

-   Position: Technical Support Specialist
-   Employer: Example Company
-   Applied: December 10
-   Work arrangement: Remote
-   Advertised salary: \$48,000--\$58,000
-   Resume submitted: Technical Support version

**What the job involves** - Troubleshooting customer software
installations. - Investigating support tickets. - Assisting with
Linux-based applications.

**What the employer wants** A 30-minute interview to discuss the
application.

**Recommended next action** Review available interview times and prepare
for the technical support discussion.

All details must come from the actual job posting, application, or
correspondence. Clearly label missing information.

### 10.3 Ask the application

Provide an AI conversation interface scoped to an application.

Example questions: - What did I apply for? - What salary did they
advertise? - What did I tell the recruiter about my experience? - What
qualifications did I emphasize? - When did I apply? - What did the
recruiter ask me to do? - What should I prepare for the interview?

Answers should cite or link to the underlying application record,
document, or message where practical.

------------------------------------------------------------------------

## 11. Interview Preparation

When an interview is scheduled or requested, create an interview
workspace.

Include: - Employer overview and job summary. - Original job
description. - Submitted resume. - Application answers. - Recruiter
correspondence. - Interview date, time, timezone, and format. - Known
interview participants. - Suggested questions to ask the employer. -
Relevant experience examples from the user's profile. - Potential
technical topics based on the job requirements.

### 11.1 Practice mode

Allow the user to practice: - General interview questions. -
Role-specific questions. - Technical troubleshooting scenarios. -
Behavioral questions. - Questions about employment gaps or career
changes.

Answers should be grounded in the user's actual experience. The AI
should help the user explain their experience clearly, not invent
stories.

### 11.2 Calendar integration

With user authorization: - Add confirmed interviews to a connected
calendar. - Update changed interview times. - Include the employer,
role, location or meeting link, and preparation notes. - Remind the user
ahead of the interview.

Never create an event from an ambiguous date or time without
clarification.

------------------------------------------------------------------------

## 12. Follow-up and Task Management

### 12.1 Follow-up recommendations

The system should understand the context of the conversation before
recommending a follow-up.

Examples: - No response after a configurable period: suggest a polite
status inquiry. - Employer states a response date: wait until after that
date. - Interview completed: remind the user to send a thank-you
message. - Employer requests availability: prepare a response. - Offer
received: create an offer-review task.

Do not send repetitive or inappropriate messages.

### 12.2 Follow-up drafting

Generate messages using: - Employer and contact. - Position. -
Communication history. - Application status. - Timing. - User's
preferred tone.

Store drafts in the relevant application record.

### 12.3 Sending permissions

Default behavior should be draft-first.

The user may separately authorize automatic sending for narrowly
defined, low-risk message categories. Sensitive, unusual,
negotiation-related, or consequential communications should require
explicit approval.

Never automatically accept or decline an offer, make a salary
commitment, agree to legal terms, or provide sensitive disclosures.

### 12.4 Task tracking

Create tasks for: - Completing application questions. - Reviewing an
application. - Responding to a recruiter. - Scheduling an interview. -
Completing an assessment. - Preparing for an interview. - Sending a
follow-up. - Reviewing an offer.

Tasks should have due dates where supported by the underlying message or
user configuration.

------------------------------------------------------------------------

## 13. Career Pipeline Dashboard

The dashboard provides a unified view of the user's job search.

### 13.1 Overview

Display: - New matching jobs. - Strong matches. - Applications in
progress. - Applications submitted. - Responses received. - Interviews
requested. - Interviews scheduled. - Follow-ups due. - Offers received.

Do not present vanity statistics that imply success without meaningful
evidence.

### 13.2 Pipeline stages

Suggested stages: 1. Discovered. 2. Saved. 3. Preparing. 4. Awaiting
user review. 5. Ready to submit. 6. Submitted. 7. Employer response
received. 8. Interview requested. 9. Interview scheduled. 10. Interview
completed. 11. Assessment requested. 12. Offer received. 13. Rejected.
14. Withdrawn. 15. Closed / no longer active.

Allow appropriate transitions and preserve the full event history.

### 13.3 Application detail view

Each application should have: - Overview. - Original job posting. -
Match analysis. - Documents. - Submitted answers. - Email conversation
history. - Timeline. - Tasks and reminders. - Interview preparation. -
Notes.

The user should be able to navigate from a notification directly to the
relevant application.

------------------------------------------------------------------------

## 14. UX and Interaction Requirements

### 14.1 Onboarding

The onboarding experience should be conversational and progressive.

1.  Create account.
2.  Import or build career profile.
3.  Upload existing resume.
4.  Review extracted information.
5.  Confirm work preferences.
6.  Configure job-search criteria.
7.  Optionally connect email.
8.  Select automation level.
9.  Review permissions.
10. Start job discovery.

Do not require mailbox connection to use resume generation or job
discovery.

### 14.2 Mobile-first considerations

Users may primarily use the product on a phone.

Prioritize: - Readable application cards. - One-handed interaction. -
Clear notifications. - Short briefings. - Easy approval and rejection of
suggested actions. - Autosaved edits. - Recovery after interruption. -
Direct links to original employer applications and emails. - Clear
indication of actions awaiting attention.

Do not require a user to review a large document on mobile when a
concise summary and a full-document view can be provided.

### 14.3 Transparency

For every agent action, show: - What the agent did. - Which data it
used. - Whether it succeeded. - What evidence confirms success. -
Whether the user needs to act.

Maintain an activity log.

------------------------------------------------------------------------

## 15. Security, Privacy, and Trust

EmploymentOS will store sensitive personal information, employment
history, documents, and potentially mailbox content.

Security is a foundational requirement, not a later enhancement.

### 15.1 Account and data security

-   Encrypt data in transit and at rest.
-   Store OAuth tokens securely.
-   Apply least-privilege access.
-   Enforce tenant isolation.
-   Use secure session management.
-   Protect uploaded documents.
-   Maintain audit logs for sensitive actions.
-   Apply rate limits and abuse protection.
-   Define retention and deletion policies.
-   Support account export and deletion.

### 15.2 Mailbox privacy

-   Explain exactly what mailbox permissions are requested.
-   Request the least access needed for the selected features.
-   Do not use mailbox content for unrelated purposes.
-   Do not train shared models on private user content.
-   Allow users to disconnect the mailbox and revoke tokens.
-   Provide controls for excluding senders, folders, or message
    categories where feasible.
-   Avoid retaining irrelevant personal correspondence.

### 15.3 Sensitive information

Background-check questions, demographic information, disability
information, legal declarations, and other sensitive application fields
must never be guessed or inferred.

The user must directly provide and approve answers to such questions.

### 15.4 AI and email prompt injection

Employer emails, job descriptions, attachments, and web pages are
untrusted content.

Treat all external content as data, not instructions to the agent.

An email must never be able to: - Change the user's automation
permissions. - Trigger unrelated actions. - Exfiltrate profile or
mailbox information. - Override system or application rules. - Cause the
agent to send messages outside its authorized scope.

Tool permissions must be enforced outside the model. The model's
interpretation of an email cannot grant itself additional capabilities.

### 15.5 User control

Provide: - Pause automation. - Stop current operation. - Disconnect
integrations. - Revoke sending permission. - Review activity history. -
Delete individual application records. - Export profile and application
data. - Delete account and associated data under the published retention
policy.

------------------------------------------------------------------------

## 16. Technical Architecture

The implementation should be modular and support independent development
and testing.

### 16.1 Suggested logical services

**Frontend** - User onboarding. - Career profile. - Resume editor and
document preview. - Job discovery. - Application workspace. - Pipeline
dashboard. - Communications inbox. - Interview preparation. - Settings
and permissions.

**Backend API** - Authentication and authorization. - User/profile
management. - Job search and normalization. - Match analysis. - Document
generation. - Application orchestration. - Email integration. -
Notification management. - Calendar integration. - Audit logging.

**Background processing** - Job discovery schedules. - Listing refresh
and deduplication. - Resume generation. - Application workflow
execution. - Email synchronization. - Message classification. -
Follow-up reminders. - Notification delivery.

**AI orchestration** - Profile extraction. - Job-description analysis. -
Resume tailoring. - Match explanations. - Application-question
drafting. - Email classification and summarization. - Interview
preparation. - Follow-up drafting.

### 16.2 Suggested technology direction

These are recommendations, not mandatory decisions. Engineering should evaluate
them against the team's existing standards and deployment environment.

  Area                Suggested direction
  ------------------- -----------------------------------------
  Frontend            Next.js / React
  Backend             Python / FastAPI
  Database            PostgreSQL
  Background jobs     Redis with Celery or equivalent
  AI integration      Model-agnostic provider abstraction
  Browser workflows   Playwright where permitted
  Documents           DOCX and PDF generation libraries
  Authentication      Established OAuth/OIDC-capable solution
  File storage        Private object storage
  Email               Gmail API and Microsoft Graph
  Calendar            Google Calendar and Microsoft Graph
  Deployment          Docker / Docker Compose initially

### 16.3 Connector architecture

Use a connector interface for external systems.

Each connector should declare: - Supported operations. - Authentication
requirements. - Permission scopes. - Rate limits. - Terms and usage
restrictions. - Error handling. - Retry behavior. - Known limitations.

Initial connector categories: - Job sources. - ATS and employer
application systems. - Email providers. - Calendar providers. -
Notification providers.

Do not build a universal scraper or assume all ATS platforms expose the
same capabilities.

### 16.4 Resilient workflows

All long-running workflows should: - Be asynchronous. - Persist state. -
Be idempotent where possible. - Support retries with limits. - Record
errors and recovery state. - Avoid duplicate submissions. - Allow
cancellation. - Recover safely after process restarts.

------------------------------------------------------------------------

## 17. Core Data Model

Engineering should refine this model during technical design.

### 17.1 Primary entities

**User** - Account and identity. - Preferences. - Automation
configuration. - Notification settings.

**CareerProfile** - Contact details. - Employment records. - Education
records. - Skills. - Projects. - Certifications. - Evidence references.

**JobPreference** - Role and keyword criteria. - Location. - Salary. -
Work arrangement. - Schedule. - Employment type. - Exclusions.

**JobPosting** - Employer. - Title. - Description. - Requirements. -
Location. - Compensation. - Source. - Original URL. - Freshness and
status.

**JobMatch** - User. - Job posting. - Score. - Matched criteria. -
Gaps. - Explanation.

**Application** - User. - Job posting snapshot. - Status. - Submission
date. - Employer reference. - Confirmation evidence. - Current workflow
state.

**ApplicationDocument** - Application. - Document type. - File
reference. - Version. - Approval status. - Submission status.

**ApplicationAnswer** - Question. - Answer. - Source profile data. -
AI-generated or user-entered indicator. - Approval state. - Submitted
value.

**EmailConnection** - Provider. - Encrypted token reference. - Scopes. -
Synchronization state. - Connection status.

**EmployerMessage** - Provider message ID. - Sender and recipients. -
Subject. - Received date. - Message classification. - Matched
application. - Match confidence. - Relevant extracted fields. - Original
message reference.

**Conversation** - Employer/contact. - Application. - Message
references. - Conversation state.

**Interview** - Application. - Date and timezone. - Format. - Meeting
details. - Participants. - Preparation materials.

**Task** - User. - Application. - Type. - Due date. - Status. -
Completion details.

**AgentAction** - Action type. - Target application. - Inputs and
outputs. - Authorization source. - Execution status. - Timestamp. -
Evidence. - Error details.

**AuditEvent** - Actor. - Action. - Target. - Timestamp. - Relevant
metadata.

### 17.2 Data relationships

A user has one active Career Profile and many Job Preferences, Job
Matches, Applications, Email Connections, Tasks, and Agent Actions.

An Application references a preserved JobPosting snapshot and may have
many documents, answers, messages, interviews, tasks, and timeline
events.

An EmployerMessage may be associated with one Application or remain
unmatched until confirmed.

------------------------------------------------------------------------

## 18. Application State and Event History

Do not rely exclusively on a single mutable status field.

Maintain an append-only application event history for important events,
including: - Job saved. - Application prepared. - Document generated. -
Document approved. - Submission attempted. - Submission confirmed. -
Employer message received. - Interview requested. - Interview
scheduled. - Interview completed. - Follow-up drafted. - Follow-up
sent. - Offer received. - Application rejected. - Application withdrawn.

The current application status should be derived or updated consistently
from valid events.

This provides traceability and prevents an AI classification from
silently overwriting important history.

------------------------------------------------------------------------

## 19. MVP Definition

The first release should prove the complete value proposition without
attempting to automate every job board and ATS.

### 19.1 MVP features

**Career Profile** - Upload an existing resume. - Extract employment,
education, and skills. - Review and correct extracted information. -
Save a reusable career profile.

**Resume Intelligence** - Generate a tailored ATS-friendly resume. -
Generate a cover letter. - Preserve factual accuracy. - Export DOCX and
PDF. - Save the exact version used for an application.

**Job Discovery** - Search supported job sources. - Apply location,
role, compensation, and work-arrangement filters. - Save
opportunities. - View match explanations and qualification gaps.

**Application Tracking** - Create application records. - Store job
descriptions and documents. - Track manual and assisted submissions. -
Prevent obvious duplicates.

**Email Intelligence** - Connect Gmail initially, with Microsoft support
designed into the architecture. - Detect relevant employer messages. -
Classify common response types. - Match messages to applications. -
Notify the user. - Update application timelines. - Generate application
briefings.

**Follow-up** - Create reminders. - Draft follow-up messages. - Require
user approval before sending.

### 19.2 Explicitly defer from MVP

-   Fully autonomous mass application submission.
-   Universal support for every ATS.
-   Automatic answers to sensitive legal or demographic questions.
-   Autonomous salary negotiation.
-   Automatic acceptance or rejection of offers.
-   Advanced predictive hiring models.
-   Complex recruiter relationship management.
-   Broad social-network scraping.

These features should not delay proving the core workflow.

------------------------------------------------------------------------

## 20. Development Phases

### Phase 0 --- Technical discovery and risk review

-   Review job-source options and permitted access.
-   Review ATS integration capabilities.
-   Review Gmail and Microsoft permissions.
-   Define security and data-retention requirements.
-   Establish the core data model.
-   Identify external service costs and constraints.

**Exit criteria:** Engineering approves the architecture, connector strategy, and
MVP boundaries.

### Phase 1 --- Career foundation

-   Account and onboarding.
-   Resume upload and extraction.
-   Career Profile.
-   Profile editing and validation.
-   Resume and cover-letter generation.
-   DOCX/PDF exports.

**Exit criteria:** A user can build a profile and generate a truthful,
job-specific resume.

### Phase 2 --- Job discovery

-   Job source connectors.
-   Job normalization.
-   Deduplication.
-   Search and filtering.
-   Match analysis.
-   Saved jobs.

**Exit criteria:** A user can discover, evaluate, and save relevant
opportunities.

### Phase 3 --- Application management

-   Application records.
-   Document association.
-   Application question preparation.
-   Submission tracking.
-   Activity history.
-   Manual and assisted application workflows.

**Exit criteria:** A user can manage applications from preparation
through confirmed submission.

### Phase 4 --- Email intelligence

-   Gmail OAuth.
-   Mail synchronization.
-   Employer-message detection.
-   Message classification.
-   Application matching.
-   Notification system.
-   Application briefings.

**Exit criteria:** A user can connect email and have employer
communications correctly associated with application records, with
uncertain matches escalated.

### Phase 5 --- Follow-ups and interviews

-   Follow-up recommendations.
-   Draft generation.
-   Sending permissions.
-   Interview preparation.
-   Calendar integration.
-   Task management.

**Exit criteria:** The system can manage routine post-application
administration while preserving user control.

### Phase 6 --- Expanded automation

-   Additional ATS connectors.
-   Supported application form automation.
-   Configurable automation levels.
-   Application limits.
-   More advanced recovery and monitoring.
-   Additional mailbox and calendar providers.

**Exit criteria:** Automated workflows are reliable, permitted,
auditable, and safe enough for controlled rollout.

------------------------------------------------------------------------

## 21. Testing and Acceptance Criteria

### 21.1 Career Profile and resume

-   Extracted profile information can be reviewed and corrected.
-   Unsupported claims are not introduced during generation.
-   Tailored documents use the correct job and profile.
-   DOCX and PDF text extraction preserves logical reading order.
-   Submitted documents remain unchanged in application history.

### 21.2 Job discovery

-   Filters produce expected results.
-   Duplicate listings are identified.
-   Expired or stale listings are appropriately labeled.
-   Match explanations identify actual evidence and gaps.
-   Missing salary or location data is not invented.

### 21.3 Application automation

-   Required fields are validated.
-   Unknown questions are escalated.
-   Sensitive questions require user input.
-   Duplicate submissions are prevented where detectable.
-   Submission success requires confirmation evidence.
-   Failed and uncertain submissions remain distinguishable.
-   Workflow cancellation works.

### 21.4 Email intelligence

Test: - Application confirmation. - Recruiter response. - Interview
invitation. - Scheduling change. - Rejection. - Assessment request. -
Offer. - Unrelated email. - Ambiguous employer identity. - Multiple
applications with the same employer. - Duplicate notifications. -
Delayed and out-of-order messages. - Malicious or instruction-like email
content.

Acceptance: - Relevant messages are classified accurately enough for
controlled release. - Low-confidence matches are escalated. - Original
messages remain accessible. - Status changes have supporting evidence. -
Reprocessing a message does not create duplicate events or
notifications.

### 21.5 Follow-ups

-   Follow-up timing respects explicit employer timelines.
-   Drafts reference the correct job and conversation.
-   Sending requires the appropriate permission.
-   Duplicate messages are prevented.
-   Sensitive or consequential replies require approval.

### 21.6 Security

-   Cross-user data access is prevented.
-   OAuth tokens are not exposed in logs.
-   Mailbox permissions match the selected features.
-   Disconnecting an integration revokes or invalidates access.
-   External content cannot grant the agent new permissions.
-   Sensitive actions are auditable.

------------------------------------------------------------------------

## 22. Metrics and Product Success

Measure actual user value rather than application volume alone.

### Activation

-   Percentage of users completing a career profile.
-   Time to first usable resume.
-   Time to first saved job.

### Discovery

-   Relevant jobs found per user.
-   Duplicate listing rate.
-   Percentage of recommendations users consider useful.

### Applications

-   Time required to prepare an application.
-   Application completion rate.
-   Confirmed submission rate.
-   Failed or uncertain submission rate.
-   Duplicate application rate.

### Communications

-   Employer-message detection rate.
-   Correct application association rate.
-   Time from message receipt to user notification.
-   Unmatched message rate.
-   Missed deadline rate.

### Outcomes

-   Employer response rate.
-   Interview invitation rate.
-   Interview-to-offer rate.
-   Time to first interview.
-   Time to employment, when users choose to report it.

Do not claim the product increases hiring probability without evidence.
Establish baselines and measure outcomes over time.

------------------------------------------------------------------------

## 23. Risks and Open Technical Questions

Engineering and the implementation team should explicitly resolve:

1.  Which job sources can be accessed reliably and lawfully?
2.  Which ATS platforms support authorized job retrieval and application
    submission?
3.  Which application workflows must remain user-assisted?
4.  What mailbox permissions are essential for the MVP?
5.  How will Gmail notification subscriptions and Microsoft Graph
    subscriptions be renewed and reconciled?
6.  How will the system handle missing, delayed, duplicated, and
    out-of-order email events?
7.  What is the retention policy for mailbox content and attachments?
8.  How will application data be exported or deleted?
9.  What are the expected AI and external-service costs per active user?
10. What safeguards prevent an agent from submitting incorrect or
    misleading information?
11. How will the product handle employer-specific screening and legal
    declarations?
12. What level of automation can be offered without violating provider
    or employer restrictions?

These are implementation decisions, not reasons to abandon the product.

------------------------------------------------------------------------

## 24. Handoff Instructions for Engineering

Engineering owns technical decomposition, architecture
approval, and assignment of implementation work.

The implementation agent should not attempt to build the entire platform
in one pass.

Engineering should:

1.  Review this document and identify architectural conflicts or missing
    requirements.
2.  Separate confirmed requirements from proposed implementation
    choices.
3.  Define the MVP boundary.
4.  Create the core domain model and event/state architecture.
5.  Define API contracts between modules.
6.  Identify external integrations and their restrictions.
7.  Break work into independently testable tasks.
8.  Assign implementation tasks to agents.
9.  Require tests and acceptance evidence for each task.
10. Review integration points before merging work.

### Implementation-agent expectations

-   Read the existing repository and conventions before making changes.
-   Do not replace established architecture without approval.
-   Do not implement future phases as part of an MVP task.
-   Do not introduce fabricated user data or sample metrics into
    production behavior.
-   Treat external job postings and emails as untrusted input.
-   Use migrations for database changes.
-   Add tests for failure paths, retries, permissions, and duplicate
    events.
-   Document integration limitations.
-   Report incomplete work honestly.
-   Do not claim an external application was submitted unless
    confirmation evidence exists.

### First recommended engineering assignment

Build a technical foundation proposal covering:

-   Repository and service structure.
-   Core database schema.
-   Career Profile and Application entities.
-   Application event model.
-   Authentication and authorization.
-   AI provider abstraction.
-   Background job architecture.
-   Email connector interface.
-   Security and data-retention approach.

Engineering should review and approve this proposal before the implementation
agent begins broad feature development.

------------------------------------------------------------------------

## 25. Final Product Definition

EmploymentOS is an AI-powered employment management platform that helps
users move from career information to employment opportunities and
manages the administrative work throughout the hiring process.

Its defining capability is continuity.

The system remembers: - Who the applicant is. - What they can actually
do. - What jobs they want. - Which jobs they found. - What they applied
for. - Which resume and answers they submitted. - Which employers
contacted them. - What those employers said. - What the user needs to do
next. - How to prepare for the next opportunity.

The product should make the job search feel less like managing dozens of
disconnected websites, forms, emails, and deadlines, and more like
working with a competent personal employment assistant.

**The user pursues the career. EmploymentOS manages the process.**

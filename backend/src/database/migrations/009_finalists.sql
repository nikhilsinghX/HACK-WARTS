-- Only replace the original seed deadline. Retain organizer overrides.
UPDATE hackwarts.event_settings SET reg_deadline_at='2027-02-12T23:59:00+05:30',updated_at=now()
WHERE id=1 AND reg_deadline_at='2027-01-30T23:59:00+05:30' AND event_start_at='2027-02-13T09:00:00+05:30';
-- Apply using the project migrator. Existing queues retain their original modes.
ALTER TABLE hackwarts.email_jobs DROP CONSTRAINT email_jobs_provider_check,
 DROP CONSTRAINT chk_email_jobs_delivery_mode,
 DROP CONSTRAINT chk_email_jobs_job_type,
 ADD CONSTRAINT email_jobs_provider_check CHECK (provider IN ('mock','resend','gmail')),
 ADD CONSTRAINT chk_email_jobs_delivery_mode CHECK (delivery_mode IN ('mock','resend','gmail','unknown')),
 ADD CONSTRAINT chk_email_jobs_job_type CHECK(job_type IN ('registration_confirmation','shortlisting_notification',
 'approval_notification','participant_pass','rejection_notification','cancellation_notification',
 'withdrawal_confirmation','inquiry_reply','finalist_pack'));

CREATE TABLE hackwarts.arrivals (
 pass_id uuid PRIMARY KEY REFERENCES hackwarts.participant_passes(id),
 admin_id uuid NOT NULL REFERENCES hackwarts.admin_profiles(id),
 arrived_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hackwarts.gmail_reservations (
 job_id uuid PRIMARY KEY REFERENCES hackwarts.email_jobs(id),
 reserved_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gmail_reserved ON hackwarts.gmail_reservations(reserved_at);
ALTER TABLE hackwarts.arrivals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hackwarts.gmail_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hackwarts.arrivals,hackwarts.gmail_reservations FROM PUBLIC;
GRANT SELECT,INSERT ON hackwarts.arrivals,hackwarts.gmail_reservations TO hackwarts_app;
CREATE POLICY staff_arrivals ON hackwarts.arrivals FOR SELECT TO hackwarts_app USING(true);
CREATE POLICY record_arrival ON hackwarts.arrivals FOR INSERT TO hackwarts_app WITH CHECK(true);
CREATE POLICY staff_quota ON hackwarts.gmail_reservations FOR SELECT TO hackwarts_app USING(true);
CREATE POLICY reserve_slot ON hackwarts.gmail_reservations FOR INSERT TO hackwarts_app WITH CHECK(true);

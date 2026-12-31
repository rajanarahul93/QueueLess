-- The assistant gives this number to anyone who writes about suicide or self-harm.
-- 14416 is Tele-MANAS, India's free national mental health line.
ALTER TABLE clinic_settings ADD COLUMN mental_health_number text NOT NULL DEFAULT '14416';

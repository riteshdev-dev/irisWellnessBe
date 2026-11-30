-- Additive website CMS schema. Does not alter certification, user, course, or certificate tables
-- beyond optional FKs with ON DELETE SET NULL.

CREATE TABLE IF NOT EXISTS website_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  published_at TIMESTAMPTZ,
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS website_pages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS website_content_revisions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(40) NOT NULL,
  payload JSONB NOT NULL,
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS website_revisions_entity_idx
  ON website_content_revisions (entity_type, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS website_media (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  folder VARCHAR(40) NOT NULL,
  original_name VARCHAR(200) NOT NULL DEFAULT '',
  mime_type VARCHAR(80) NOT NULL,
  size_bytes INTEGER NOT NULL,
  alt_text VARCHAR(200) NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS website_services (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INTEGER NOT NULL DEFAULT 0,
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS website_services_status_idx ON website_services (status, is_active, display_order);

CREATE TABLE IF NOT EXISTS training_programs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  course_id BIGINT REFERENCES courses (id) ON DELETE SET NULL,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  display_order INTEGER NOT NULL DEFAULT 0,
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS training_programs_status_idx ON training_programs (status, display_order);

CREATE TABLE IF NOT EXISTS training_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  event_kind VARCHAR(20) NOT NULL CHECK (event_kind IN ('camp', 'workshop')),
  start_at TIMESTAMPTZ,
  end_at TIMESTAMPTZ,
  registration_deadline TIMESTAMPTZ,
  seats_capacity INTEGER CHECK (seats_capacity IS NULL OR seats_capacity >= 0),
  seats_taken INTEGER NOT NULL DEFAULT 0 CHECK (seats_taken >= 0),
  accepts_registration BOOLEAN NOT NULL DEFAULT TRUE,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived', 'cancelled')),
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS training_events_kind_status_idx ON training_events (event_kind, status, start_at);

CREATE TABLE IF NOT EXISTS blog_categories (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blogs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  category_id BIGINT REFERENCES blog_categories (id),
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS blogs_status_idx ON blogs (status, published_at DESC);
CREATE INDEX IF NOT EXISTS blogs_category_idx ON blogs (category_id);

CREATE TABLE IF NOT EXISTS gallery_images (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  display_order INTEGER NOT NULL DEFAULT 0,
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS gallery_images_status_idx ON gallery_images (status, display_order);

CREATE TABLE IF NOT EXISTS testimonials (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  is_approved BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0,
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS testimonials_public_idx ON testimonials (status, is_approved, display_order);

CREATE TABLE IF NOT EXISTS faqs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_json JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INTEGER NOT NULL DEFAULT 0,
  published_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES users (id),
  updated_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS faqs_public_idx ON faqs (status, is_active, display_order);

CREATE TABLE IF NOT EXISTS contact_enquiries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(30) NOT NULL DEFAULT '',
  subject VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
  admin_notes TEXT NOT NULL DEFAULT '',
  ip_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS contact_enquiries_status_idx ON contact_enquiries (status, created_at DESC);
CREATE INDEX IF NOT EXISTS contact_enquiries_email_idx ON contact_enquiries (email);

CREATE TABLE IF NOT EXISTS event_registrations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id BIGINT NOT NULL REFERENCES training_events (id) ON DELETE CASCADE,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(30) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, email)
);

CREATE INDEX IF NOT EXISTS event_registrations_event_idx ON event_registrations (event_id, status);

INSERT INTO website_settings (id, draft_json, published_json, published_at)
VALUES (
  1,
  '{
    "websiteName": "IRIS Wellness",
    "logo": "",
    "favicon": "",
    "email": "",
    "phone": "",
    "address": "",
    "businessHours": "",
    "social": { "facebook": "", "instagram": "", "linkedin": "", "youtube": "" },
    "footerDescription": "IRIS Wellness provides wellness education, professional training, and therapist certification.",
    "copyrightText": "IRIS Wellness. All rights reserved.",
    "seoTitle": "IRIS Wellness",
    "seoDescription": "Wellness education, professional training, and therapist certification.",
    "defaultShareImage": ""
  }'::jsonb,
  '{
    "websiteName": "IRIS Wellness",
    "logo": "",
    "favicon": "",
    "email": "",
    "phone": "",
    "address": "",
    "businessHours": "",
    "social": { "facebook": "", "instagram": "", "linkedin": "", "youtube": "" },
    "footerDescription": "IRIS Wellness provides wellness education, professional training, and therapist certification.",
    "copyrightText": "IRIS Wellness. All rights reserved.",
    "seoTitle": "IRIS Wellness",
    "seoDescription": "Wellness education, professional training, and therapist certification.",
    "defaultShareImage": ""
  }'::jsonb,
  NOW()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO website_pages (slug, title, draft_json, published_json, status, published_at)
SELECT * FROM (VALUES
  (
    'home',
    'Home',
    '{
      "hero": {
        "heading": "Empowering Wellness Professionals. Transforming Lives.",
        "description": "IRIS Wellness supports professional learning in wellness education, spa therapist training, and certification pathways.",
        "image": "",
        "exploreLabel": "Explore Our Programs",
        "certifyLabel": "Get Certified",
        "visible": true
      },
      "about": {
        "summary": "IRIS Wellness is a professional education platform for wellness training and therapist certification. Sample development copy — replace with approved company content.",
        "image": "",
        "buttonLabel": "Learn More",
        "visible": true
      },
      "whyChoose": {
        "heading": "Why Choose IRIS Wellness",
        "items": [
          { "title": "Structured professional learning", "description": "Curriculum designed around professional wellness skills." },
          { "title": "Flexible online education", "description": "Learn through the certification portal at your own pace." },
          { "title": "Professional skill development", "description": "Training programs that support applied spa and wellness practice." },
          { "title": "Assessment-based certification", "description": "Complete learning and pass assessments to earn a certificate." },
          { "title": "Digital certificates", "description": "Downloadable certificates issued through the certification portal." },
          { "title": "Accessible learning experience", "description": "A focused online pathway for working professionals." }
        ],
        "visible": true
      },
      "contactCta": {
        "heading": "Enquire about training and certification",
        "description": "Contact the IRIS Wellness team to ask about programs, camps, workshops, or certification.",
        "buttonLabel": "Contact Us",
        "visible": true
      },
      "sectionOrder": ["hero", "about", "services", "programs", "certification", "whyChoose", "events", "testimonials", "blogs", "gallery", "faq", "contactCta"],
      "sectionVisibility": {
        "hero": true, "about": true, "services": true, "programs": true, "certification": true,
        "whyChoose": true, "events": true, "testimonials": true, "blogs": true, "gallery": true, "faq": true, "contactCta": true
      }
    }'::jsonb,
    '{
      "hero": {
        "heading": "Empowering Wellness Professionals. Transforming Lives.",
        "description": "IRIS Wellness supports professional learning in wellness education, spa therapist training, and certification pathways.",
        "image": "",
        "exploreLabel": "Explore Our Programs",
        "certifyLabel": "Get Certified",
        "visible": true
      },
      "about": {
        "summary": "IRIS Wellness is a professional education platform for wellness training and therapist certification. Sample development copy — replace with approved company content.",
        "image": "",
        "buttonLabel": "Learn More",
        "visible": true
      },
      "whyChoose": {
        "heading": "Why Choose IRIS Wellness",
        "items": [
          { "title": "Structured professional learning", "description": "Curriculum designed around professional wellness skills." },
          { "title": "Flexible online education", "description": "Learn through the certification portal at your own pace." },
          { "title": "Professional skill development", "description": "Training programs that support applied spa and wellness practice." },
          { "title": "Assessment-based certification", "description": "Complete learning and pass assessments to earn a certificate." },
          { "title": "Digital certificates", "description": "Downloadable certificates issued through the certification portal." },
          { "title": "Accessible learning experience", "description": "A focused online pathway for working professionals." }
        ],
        "visible": true
      },
      "contactCta": {
        "heading": "Enquire about training and certification",
        "description": "Contact the IRIS Wellness team to ask about programs, camps, workshops, or certification.",
        "buttonLabel": "Contact Us",
        "visible": true
      },
      "sectionOrder": ["hero", "about", "services", "programs", "certification", "whyChoose", "events", "testimonials", "blogs", "gallery", "faq", "contactCta"],
      "sectionVisibility": {
        "hero": true, "about": true, "services": true, "programs": true, "certification": true,
        "whyChoose": true, "events": true, "testimonials": true, "blogs": true, "gallery": true, "faq": true, "contactCta": true
      }
    }'::jsonb,
    'published',
    NOW()
  ),
  (
    'about',
    'About Us',
    '{
      "introduction": "SAMPLE CONTENT FOR DEVELOPMENT: IRIS Wellness provides wellness education, spa therapist training, and professional certification. Replace this copy with approved company information.",
      "mission": "SAMPLE: Support professional development in wellness education through structured training and assessment-based certification.",
      "vision": "SAMPLE: A trusted professional pathway for wellness practitioners seeking education and certification.",
      "history": "SAMPLE: Company history has not been published. Add approved historical content in the Admin Panel.",
      "image": "",
      "values": [
        { "title": "Professional education", "description": "Learning designed for wellness practitioners." },
        { "title": "Integrity", "description": "Published information should reflect approved business content only." },
        { "title": "Accessible training", "description": "Online certification pathways for working professionals." }
      ]
    }'::jsonb,
    '{
      "introduction": "SAMPLE CONTENT FOR DEVELOPMENT: IRIS Wellness provides wellness education, spa therapist training, and professional certification. Replace this copy with approved company information.",
      "mission": "SAMPLE: Support professional development in wellness education through structured training and assessment-based certification.",
      "vision": "SAMPLE: A trusted professional pathway for wellness practitioners seeking education and certification.",
      "history": "SAMPLE: Company history has not been published. Add approved historical content in the Admin Panel.",
      "image": "",
      "values": [
        { "title": "Professional education", "description": "Learning designed for wellness practitioners." },
        { "title": "Integrity", "description": "Published information should reflect approved business content only." },
        { "title": "Accessible training", "description": "Online certification pathways for working professionals." }
      ]
    }'::jsonb,
    'published',
    NOW()
  ),
  (
    'privacy',
    'Privacy Policy',
    '{"body":"<p>This Privacy Policy page is a placeholder. Publish approved legal text from the Admin Panel before relying on it as a legal document.</p>","seoTitle":"Privacy Policy","seoDescription":"Privacy Policy for the IRIS Wellness public website."}'::jsonb,
    '{"body":"<p>This Privacy Policy page is a placeholder. Publish approved legal text from the Admin Panel before relying on it as a legal document.</p>","seoTitle":"Privacy Policy","seoDescription":"Privacy Policy for the IRIS Wellness public website."}'::jsonb,
    'published',
    NOW()
  ),
  (
    'terms',
    'Terms and Conditions',
    '{"body":"<p>These Terms and Conditions are a placeholder. Publish approved legal text from the Admin Panel before relying on them as a legal document.</p>","seoTitle":"Terms and Conditions","seoDescription":"Terms and Conditions for the IRIS Wellness public website."}'::jsonb,
    '{"body":"<p>These Terms and Conditions are a placeholder. Publish approved legal text from the Admin Panel before relying on them as a legal document.</p>","seoTitle":"Terms and Conditions","seoDescription":"Terms and Conditions for the IRIS Wellness public website."}'::jsonb,
    'published',
    NOW()
  )
) AS seed(slug, title, draft_json, published_json, status, published_at)
WHERE NOT EXISTS (SELECT 1 FROM website_pages p WHERE p.slug = seed.slug);

INSERT INTO website_services (slug, draft_json, published_json, status, is_active, display_order, published_at)
SELECT * FROM (VALUES
  ('wellness-education', '{"title":"Wellness Education","shortDescription":"Foundational education for wellness professionals.","detailedDescription":"SAMPLE: Structured wellness education content managed through the CMS.","image":""}'::jsonb, '{"title":"Wellness Education","shortDescription":"Foundational education for wellness professionals.","detailedDescription":"SAMPLE: Structured wellness education content managed through the CMS.","image":""}'::jsonb, 'published', TRUE, 1, NOW()),
  ('spa-therapist-training', '{"title":"Spa Therapist Training","shortDescription":"Practical training for spa therapy professionals.","detailedDescription":"SAMPLE: Spa therapist training overview. Replace with approved program copy.","image":""}'::jsonb, '{"title":"Spa Therapist Training","shortDescription":"Practical training for spa therapy professionals.","detailedDescription":"SAMPLE: Spa therapist training overview. Replace with approved program copy.","image":""}'::jsonb, 'published', TRUE, 2, NOW()),
  ('professional-certification', '{"title":"Professional Certification","shortDescription":"Assessment-based certification through the IRIS Wellness portal.","detailedDescription":"SAMPLE: Certification is delivered through the existing certification portal.","image":""}'::jsonb, '{"title":"Professional Certification","shortDescription":"Assessment-based certification through the IRIS Wellness portal.","detailedDescription":"SAMPLE: Certification is delivered through the existing certification portal.","image":""}'::jsonb, 'published', TRUE, 3, NOW()),
  ('skill-development', '{"title":"Skill Development","shortDescription":"Focused skill development for wellness practitioners.","detailedDescription":"SAMPLE: Skill development offering.","image":""}'::jsonb, '{"title":"Skill Development","shortDescription":"Focused skill development for wellness practitioners.","detailedDescription":"SAMPLE: Skill development offering.","image":""}'::jsonb, 'published', TRUE, 4, NOW()),
  ('wellness-workshops', '{"title":"Wellness Workshops","shortDescription":"Workshops and short-form professional sessions.","detailedDescription":"SAMPLE: Workshop overview. Upcoming dates are managed as events.","image":""}'::jsonb, '{"title":"Wellness Workshops","shortDescription":"Workshops and short-form professional sessions.","detailedDescription":"SAMPLE: Workshop overview. Upcoming dates are managed as events.","image":""}'::jsonb, 'published', TRUE, 5, NOW()),
  ('professional-development', '{"title":"Professional Development","shortDescription":"Continuing professional development for therapists.","detailedDescription":"SAMPLE: Professional development overview.","image":""}'::jsonb, '{"title":"Professional Development","shortDescription":"Continuing professional development for therapists.","detailedDescription":"SAMPLE: Professional development overview.","image":""}'::jsonb, 'published', TRUE, 6, NOW())
) AS seed(slug, draft_json, published_json, status, is_active, display_order, published_at)
WHERE NOT EXISTS (SELECT 1 FROM website_services s WHERE s.slug = seed.slug);

INSERT INTO training_programs (slug, draft_json, published_json, status, display_order, published_at)
SELECT * FROM (VALUES
  ('swedish-massage-therapy', '{"title":"Swedish Massage Therapy","shortDescription":"Introductory Swedish massage training overview.","detailedDescription":"SAMPLE development listing. Associate a certification course when available.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, '{"title":"Swedish Massage Therapy","shortDescription":"Introductory Swedish massage training overview.","detailedDescription":"SAMPLE development listing. Associate a certification course when available.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, 'published', 1, NOW()),
  ('spa-hygiene-and-safety', '{"title":"Spa Hygiene and Safety","shortDescription":"Professional hygiene and safety practices.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, '{"title":"Spa Hygiene and Safety","shortDescription":"Professional hygiene and safety practices.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, 'published', 2, NOW()),
  ('aromatherapy-fundamentals', '{"title":"Aromatherapy Fundamentals","shortDescription":"Foundational aromatherapy education.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, '{"title":"Aromatherapy Fundamentals","shortDescription":"Foundational aromatherapy education.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, 'published', 3, NOW()),
  ('deep-tissue-massage', '{"title":"Deep Tissue Massage","shortDescription":"Deep tissue massage skills overview.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, '{"title":"Deep Tissue Massage","shortDescription":"Deep tissue massage skills overview.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, 'published', 4, NOW()),
  ('professional-therapist-development', '{"title":"Professional Therapist Development","shortDescription":"Career-focused professional development.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, '{"title":"Professional Therapist Development","shortDescription":"Career-focused professional development.","detailedDescription":"SAMPLE development listing.","duration":"To be confirmed","learningObjectives":"SAMPLE learning objectives.","eligibility":"Open to wellness practitioners and trainees.","trainingMode":"Online","fee":""}'::jsonb, 'published', 5, NOW())
) AS seed(slug, draft_json, published_json, status, display_order, published_at)
WHERE NOT EXISTS (SELECT 1 FROM training_programs p WHERE p.slug = seed.slug);

INSERT INTO faqs (draft_json, published_json, status, is_active, display_order, published_at)
SELECT * FROM (VALUES
  ('{"question":"How do I start certification?","answer":"Register in the IRIS Wellness certification portal, enroll in a course, complete learning, and pass the assessment.","category":"Certification"}'::jsonb, '{"question":"How do I start certification?","answer":"Register in the IRIS Wellness certification portal, enroll in a course, complete learning, and pass the assessment.","category":"Certification"}'::jsonb, 'published', TRUE, 1, NOW()),
  ('{"question":"Are training programs the same as certification courses?","answer":"Public training program listings are managed separately. A program may optionally reference an existing certification course.","category":"Training"}'::jsonb, '{"question":"Are training programs the same as certification courses?","answer":"Public training program listings are managed separately. A program may optionally reference an existing certification course.","category":"Training"}'::jsonb, 'published', TRUE, 2, NOW()),
  ('{"question":"How do I enquire about a training camp or workshop?","answer":"Use the contact form or the event registration form on a published event page.","category":"Events"}'::jsonb, '{"question":"How do I enquire about a training camp or workshop?","answer":"Use the contact form or the event registration form on a published event page.","category":"Events"}'::jsonb, 'published', TRUE, 3, NOW())
) AS seed(draft_json, published_json, status, is_active, display_order, published_at)
WHERE NOT EXISTS (SELECT 1 FROM faqs);

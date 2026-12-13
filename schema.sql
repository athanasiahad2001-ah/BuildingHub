CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    role VARCHAR(20) NOT NULL DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(40);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique
    ON users (LOWER(email))
    WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMP NOT NULL,
    used_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_idx
    ON password_reset_tokens (user_id);

CREATE TABLE IF NOT EXISTS buildings (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    address VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE buildings
    ADD COLUMN IF NOT EXISTS postal_code VARCHAR(20),
    ADD COLUMN IF NOT EXISTS management_contact VARCHAR(255),
    ADD COLUMN IF NOT EXISTS shared_facilities TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS total_flats INTEGER CHECK (total_flats >= 0),
    ADD COLUMN IF NOT EXISTS total_parking_spaces INTEGER CHECK (total_parking_spaces >= 0),
    ADD COLUMN IF NOT EXISTS total_storage_units INTEGER CHECK (total_storage_units >= 0);

UPDATE buildings SET shared_facilities = '{}' WHERE shared_facilities IS NULL;

CREATE TABLE IF NOT EXISTS apartments (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    unit_label VARCHAR(20) NOT NULL,
    owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    size_sqm NUMERIC(8,2) NOT NULL,
    floor VARCHAR(50),
    bedrooms INTEGER,
    bathrooms NUMERIC(3,1),
    outdoor_space VARCHAR(20) CHECK (outdoor_space IS NULL OR outdoor_space IN ('none', 'balcony', 'terrace')),
    parking_space VARCHAR(50),
    storage_unit VARCHAR(50),
    roof_access VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (roof_access IN ('none', 'shared', 'private')),
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (building_id, unit_label)
);

ALTER TABLE apartments ADD COLUMN IF NOT EXISTS floor VARCHAR(50);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS bedrooms INTEGER;
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS bathrooms NUMERIC(3,1);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS outdoor_space VARCHAR(20);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS parking_space VARCHAR(50);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS storage_unit VARCHAR(50);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS roof_access VARCHAR(20);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS notes TEXT;

UPDATE apartments SET roof_access = 'none' WHERE roof_access IS NULL;
UPDATE apartments SET outdoor_space = 'none' WHERE outdoor_space IS NULL;

CREATE TABLE IF NOT EXISTS expense_categories (
    id SERIAL PRIMARY KEY,
    name VARCHAR(50) UNIQUE NOT NULL
);

INSERT INTO expense_categories (name) VALUES
    ('Electricity'),
    ('Water'),
    ('Cleaning'),
    ('Repairs'),
    ('General Maintenance'),
    ('Elevator'),
    ('Insurance'),
    ('Security'),
    ('Sinking Fund')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS expenses (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES expense_categories(id),
    amount NUMERIC(10,2) NOT NULL,
    period DATE NOT NULL,
    description TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY,
    apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
    period DATE NOT NULL,
    amount_due NUMERIC(10,2) NOT NULL,
    amount_paid NUMERIC(10,2) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid')),
    paid_at TIMESTAMP,
    recorded_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (apartment_id, period)
);

CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    content TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS message_type VARCHAR(20) NOT NULL DEFAULT 'chat';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS proposal_title VARCHAR(200);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS proposal_category VARCHAR(50);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS vote_id INTEGER;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS suggested_vendor_id INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'messages_message_type_check'
    ) THEN
        ALTER TABLE messages
            ADD CONSTRAINT messages_message_type_check
            CHECK (message_type IN ('chat', 'proposal'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS proposal_ballots (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    choice VARCHAR(20) NOT NULL CHECK (choice IN ('support', 'oppose')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS messages_building_id_idx ON messages (building_id);
CREATE INDEX IF NOT EXISTS proposal_ballots_message_id_idx ON proposal_ballots (message_id);

CREATE TABLE IF NOT EXISTS vendors (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    category VARCHAR(50) NOT NULL,
    contact_person VARCHAR(120),
    phone VARCHAR(40),
    email VARCHAR(255),
    website VARCHAR(255),
    notes TEXT,
    building_id INTEGER REFERENCES buildings(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT vendors_category_check CHECK (category IN (
        'Cleaning',
        'Plumber',
        'Electrician',
        'Mechanical/HVAC',
        'Elevator',
        'Gardening',
        'Security',
        'Pest control',
        'Painting',
        'General maintenance',
        'Other'
    ))
);

ALTER TABLE vendors ADD COLUMN IF NOT EXISTS cost_amount NUMERIC(10,2);
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS cost_unit VARCHAR(50);
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS cost_notes TEXT;

CREATE INDEX IF NOT EXISTS vendors_category_idx ON vendors (category);
CREATE INDEX IF NOT EXISTS vendors_building_id_idx ON vendors (building_id);
CREATE INDEX IF NOT EXISTS vendors_is_active_idx ON vendors (is_active);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'messages_suggested_vendor_id_fkey'
    ) THEN
        ALTER TABLE messages
            ADD CONSTRAINT messages_suggested_vendor_id_fkey
            FOREIGN KEY (suggested_vendor_id) REFERENCES vendors(id) ON DELETE SET NULL;
    END IF;
END $$;

-- Many-to-many: empty set means "all buildings" (same as legacy vendors.building_id IS NULL)
CREATE TABLE IF NOT EXISTS vendor_buildings (
    vendor_id INTEGER NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    PRIMARY KEY (vendor_id, building_id)
);

CREATE INDEX IF NOT EXISTS vendor_buildings_building_id_idx ON vendor_buildings (building_id);

INSERT INTO vendor_buildings (vendor_id, building_id)
SELECT v.id, v.building_id
FROM vendors v
WHERE v.building_id IS NOT NULL
ON CONFLICT DO NOTHING;

ALTER TABLE expenses ADD COLUMN IF NOT EXISTS vendor_id INTEGER REFERENCES vendors(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS expenses_vendor_id_idx ON expenses (vendor_id);

CREATE TABLE IF NOT EXISTS vendor_votes (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    category VARCHAR(50),
    deadline TIMESTAMP,
    status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    winning_option_id INTEGER,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    closed_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vendor_vote_options (
    id SERIAL PRIMARY KEY,
    vote_id INTEGER NOT NULL REFERENCES vendor_votes(id) ON DELETE CASCADE,
    vendor_id INTEGER REFERENCES vendors(id) ON DELETE SET NULL,
    label VARCHAR(150),
    cost_amount NUMERIC(10,2),
    cost_unit VARCHAR(50),
    cost_notes TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'vendor_votes_winning_option_id_fkey'
    ) THEN
        ALTER TABLE vendor_votes
            ADD CONSTRAINT vendor_votes_winning_option_id_fkey
            FOREIGN KEY (winning_option_id) REFERENCES vendor_vote_options(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS vendor_vote_ballots (
    id SERIAL PRIMARY KEY,
    vote_id INTEGER NOT NULL REFERENCES vendor_votes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    option_id INTEGER NOT NULL REFERENCES vendor_vote_options(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (vote_id, user_id)
);

CREATE INDEX IF NOT EXISTS vendor_votes_building_id_idx ON vendor_votes (building_id);
CREATE INDEX IF NOT EXISTS vendor_votes_status_idx ON vendor_votes (status);
CREATE INDEX IF NOT EXISTS vendor_vote_options_vote_id_idx ON vendor_vote_options (vote_id);
CREATE INDEX IF NOT EXISTS vendor_vote_ballots_vote_id_idx ON vendor_vote_ballots (vote_id);

-- Link community proposals to vendor votes (after vendor_votes exists)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'messages_vote_id_fkey'
    ) THEN
        ALTER TABLE messages
            ADD CONSTRAINT messages_vote_id_fkey
            FOREIGN KEY (vote_id) REFERENCES vendor_votes(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS messages_vote_id_idx ON messages (vote_id);

/**
 * V7.0.2 California-Diverse Driver Name Lexicon & Realistic Gender Weighting
 *
 * US commercial truck drivers are roughly 88% Male / 12% Female in industry data.
 * Pool size: 80 male × 120 last = 9,600 + 80 female × 120 last = 9,600 => 19,200 combos.
 */

export const DRIVER_FEMALE_RATIO = 0.12;

export const MALE_FIRST_NAMES = [
  'James', 'John', 'Robert', 'Michael', 'William', 'David', 'Richard', 'Joseph',
  'Thomas', 'Charles', 'Christopher', 'Daniel', 'Matthew', 'Anthony', 'Mark', 'Donald',
  'Steven', 'Paul', 'Andrew', 'Joshua', 'Kenneth', 'Kevin', 'Brian', 'George',
  'Timothy', 'Ronald', 'Edward', 'Jason', 'Jeffrey', 'Ryan', 'Jacob', 'Gary',
  'Nicholas', 'Eric', 'Jonathan', 'Stephen', 'Larry', 'Justin', 'Scott', 'Brandon',
  'Benjamin', 'Samuel', 'Gregory', 'Alexander', 'Frank', 'Patrick', 'Raymond', 'Jack',
  'Dennis', 'Jerry', 'Tyler', 'Aaron', 'Jose', 'Carlos', 'Miguel', 'Luis',
  'Jorge', 'Jesus', 'Alejandro', 'Rafael', 'Hector', 'Sergio', 'Fernando', 'Ricardo',
  'Diego', 'Mateo', 'Oscar', 'Ramon', 'Javier', 'Pedro', 'Marco', 'Victor',
  'Marcus', 'Derrick', 'Terrence', 'Andre', 'Malik', 'Wei', 'Kenji', 'Raj'
];

export const FEMALE_FIRST_NAMES = [
  'Mary', 'Patricia', 'Jennifer', 'Linda', 'Elizabeth', 'Barbara', 'Susan', 'Jessica',
  'Sarah', 'Karen', 'Lisa', 'Nancy', 'Betty', 'Margaret', 'Sandra', 'Ashley',
  'Kimberly', 'Emily', 'Donna', 'Michelle', 'Carol', 'Amanda', 'Dorothy', 'Melissa',
  'Deborah', 'Stephanie', 'Rebecca', 'Sharon', 'Laura', 'Cynthia', 'Kathleen', 'Amy',
  'Angela', 'Shirley', 'Anna', 'Brenda', 'Pamela', 'Emma', 'Nicole', 'Helen',
  'Samantha', 'Katherine', 'Christine', 'Debra', 'Rachel', 'Carolyn', 'Janet', 'Catherine',
  'Maria', 'Heather', 'Diane', 'Ruth', 'Julie', 'Olivia', 'Joyce', 'Virginia',
  'Victoria', 'Kelly', 'Lauren', 'Christina', 'Joan', 'Evelyn', 'Judith', 'Megan',
  'Cheryl', 'Andrea', 'Hannah', 'Jacqueline', 'Martha', 'Gloria', 'Teresa', 'Ann',
  'Elena', 'Sofia', 'Carmen', 'Rosa', 'Gabriela', 'Lucia', 'Mei', 'Priya'
];

export const LAST_NAMES = [
  'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis',
  'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas',
  'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Perez', 'Thompson', 'White',
  'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson', 'Walker', 'Young',
  'Allen', 'King', 'Wright', 'Scott', 'Torres', 'Nguyen', 'Hill', 'Flores',
  'Green', 'Adams', 'Nelson', 'Baker', 'Hall', 'Rivera', 'Campbell', 'Mitchell',
  'Carter', 'Roberts', 'Gomez', 'Phillips', 'Evans', 'Turner', 'Diaz', 'Parker',
  'Cruz', 'Edwards', 'Collins', 'Reyes', 'Stewart', 'Morris', 'Morales', 'Murphy',
  'Cook', 'Rogers', 'Gutierrez', 'Ortiz', 'Morgan', 'Cooper', 'Peterson', 'Bailey',
  'Reed', 'Kelly', 'Howard', 'Ramos', 'Kim', 'Cox', 'Ward', 'Richardson',
  'Watson', 'Brooks', 'Chavez', 'Wood', 'James', 'Bennett', 'Gray', 'Mendoza',
  'Ruiz', 'Hughes', 'Price', 'Alvarez', 'Castillo', 'Sanders', 'Patel', 'Myers',
  'Long', 'Ross', 'Foster', 'Jimenez', 'Powell', 'Jenkins', 'Perry', 'Russell',
  'Sullivan', 'Bell', 'Coleman', 'Butler', 'Henderson', 'Barnes', 'Gonzales', 'Fisher',
  'Vasquez', 'Simmons', 'Romero', 'Jordan', 'Patterson', 'Alexander', 'Hamilton', 'Graham'
];

/**
 * Generate a driver identity ({ name, gender }) using realistic gender weighting
 * and avoiding collisions with any names already present in `usedNames`.
 */
export function pickUniqueDriverIdentity(usedNames = null, rng = Math.random, forcedGender = null) {
  const taken = usedNames instanceof Set ? usedNames : new Set();
  for (let attempt = 0; attempt < 120; attempt++) {
    const gender = forcedGender === 'Female' || forcedGender === 'Male'
      ? forcedGender
      : (rng() < DRIVER_FEMALE_RATIO ? 'Female' : 'Male');
    const firstPool = gender === 'Female' ? FEMALE_FIRST_NAMES : MALE_FIRST_NAMES;
    const first = firstPool[Math.floor(rng() * firstPool.length)];
    const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
    const full = `${first} ${last}`;
    if (!taken.has(full)) {
      taken.add(full);
      return { name: full, gender };
    }
  }
  const gender = forcedGender === 'Female' ? 'Female' : 'Male';
  const firstPool = gender === 'Female' ? FEMALE_FIRST_NAMES : MALE_FIRST_NAMES;
  const first = firstPool[Math.floor(rng() * firstPool.length)];
  const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
  const fallback = `${first} ${last}`;
  taken.add(fallback);
  return { name: fallback, gender };
}

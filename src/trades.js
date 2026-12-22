// Ready-made setups for a few trades: the services and prices to start from, and words that fit.
// Prices are starting points to change, in whole currency units.

export const TRADES = {
  cleaning: {
    name: 'House cleaning', job: 'clean', crew: 'we',
    services: [
      { name: 'Standard clean', minutes: 120, from: 120, description: 'Kitchen, bathrooms, dusting, floors.' },
      { name: 'Deep clean', minutes: 240, from: 240, description: 'Everything in a standard clean, plus inside cupboards, skirting boards and behind appliances.' },
      { name: 'Move-out clean', minutes: 300, from: 320, description: 'An empty home, ready for the next people.' },
    ],
    extras: ['Oven and fridge add-on', 'Inside windows', 'Laundry and ironing'],
    hours: { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '17:00', step: 60 },
  },
  plumbing: {
    name: 'Plumbing', job: 'visit', crew: 'our plumber',
    services: [
      { name: 'Call-out and diagnosis', minutes: 60, from: 95, description: 'We find the problem and quote the fix.' },
      { name: 'Drain unblocking', minutes: 90, from: 150, description: 'Sinks, showers, toilets and outside drains.' },
      { name: 'Water heater service', minutes: 120, from: 180, description: 'A yearly check and flush.' },
    ],
    extras: ['Parts', 'Extra hour of labour', 'Disposal of old fittings'],
    hours: { days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00', step: 30 },
  },
  lawn: {
    name: 'Lawn care', job: 'visit', crew: 'our crew',
    services: [
      { name: 'Lawn mowing', minutes: 60, from: 45, description: 'Mow, edge and clear the clippings.' },
      { name: 'Hedge trimming', minutes: 120, from: 120, description: 'Shape and tidy, with the cuttings taken away.' },
      { name: 'Spring clean-up', minutes: 180, from: 220, description: 'Leaves, beds and a first mow.' },
    ],
    extras: ['Green waste removal', 'Fertiliser', 'Extra hour'],
    hours: { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '18:00', step: 60 },
  },
  handyman: {
    name: 'Handyman', job: 'job', crew: 'we',
    services: [
      { name: 'Small repairs, first hour', minutes: 60, from: 85, description: 'Doors, shelves, taps, flat-pack and odd jobs.' },
      { name: 'Half day', minutes: 240, from: 300, description: 'A list of jobs, done in one visit.' },
      { name: 'TV and shelf mounting', minutes: 90, from: 120, description: 'Fixed to the wall, cables tidied.' },
    ],
    extras: ['Materials', 'Extra hour', 'Rubbish removal'],
    hours: { days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00', step: 60 },
  },
};

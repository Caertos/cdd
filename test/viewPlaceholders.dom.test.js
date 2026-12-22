/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render } from '@testing-library/react';
import { ImagesView } from '../src/views/ImagesView.jsx';
import { STRINGS } from '../src/helpers/strings.js';

describe('view placeholders', () => {
  test('ImagesView shows its honest placeholder', () => {
    expect(typeof STRINGS.views.imagesPlaceholder).toBe('string');
    expect(STRINGS.views.imagesPlaceholder.length).toBeGreaterThan(0);
    const { getByText } = render(<ImagesView />);
    expect(getByText(STRINGS.views.imagesPlaceholder)).toBeTruthy();
  });
});
